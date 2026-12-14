#include "moonlight_wasm.hpp"

#include <condition_variable>
#include <functional>
#include <mutex>
#include <cstdint>
#include <vector>

#include <h264_stream.h>

#include <assert.h>
#include <pthread.h>
#include <unistd.h>

#include "samsung/wasm/elementary_audio_track_config.h"
#include "samsung/wasm/elementary_media_packet.h"
#include "samsung/wasm/elementary_video_track_config.h"
#include "samsung/html/html_media_element_listener.h"
#include "samsung/wasm/operation_result.h"

#define INITIAL_DECODE_BUFFER_LEN 1024 * 1024
#define MAX_SPS_EXTRA_SIZE 32

using std::chrono_literals::operator""s;
using std::chrono_literals::operator""ms;
using EmssReadyState = samsung::wasm::ElementaryMediaStreamSource::ReadyState;
using EmssOperationResult = samsung::wasm::OperationResult;
using EmssAsyncResult = samsung::wasm::OperationResult;
using HTMLAsyncResult = samsung::wasm::OperationResult;
using TimeStamp = samsung::wasm::Seconds;

static constexpr TimeStamp kFrameTimeMargin = 0.5ms;
static constexpr TimeStamp kPacingSpinTime = 1ms;
static constexpr TimeStamp kTimeWindow = 1s;
static constexpr uint32_t kSampleRate = 48000;

// Maximum time to wait for each step of the media pipeline setup. The TV normally completes each
// step well within a second, but never completes some of them when it doesn't support the stream.
static constexpr std::chrono::milliseconds kMediaSetupTimeout{5000};

static uint32_t s_VideoFormat = 0;
static uint32_t s_Width = 0;
static uint32_t s_Height = 0;
static uint32_t s_Framerate = 0;

static std::vector<unsigned char> s_DecodeBuffer;

static TimeStamp s_frameDuration;
static TimeStamp s_pktPts;
static TimeStamp s_ptsDiff;
static TimeStamp s_lastSec;

static std::chrono::time_point<std::chrono::steady_clock> s_firstAppend;
static std::chrono::time_point<std::chrono::steady_clock> s_lastTime;

static bool s_hasFirstFrame = false;
static bool s_FramePacingEnabled = false;

static uint64_t totalBytes = 0;
static int m_LastFrameNumber = 0;

static std::string s_StatString = "";

static VIDEO_STATS m_ActiveWndVideoStats;
static VIDEO_STATS m_LastWndVideoStats;
static VIDEO_STATS m_GlobalVideoStats;

MoonlightInstance::SourceListener::SourceListener(
  MoonlightInstance* instance
) : m_Instance(instance) {}

void MoonlightInstance::SourceListener::OnSourceOpen() {
  ClLogMessage("Elementary media stream source state: Open\n");
  std::unique_lock<std::mutex> lock(m_Instance->m_Mutex);
  m_Instance->m_EmssReadyState = EmssReadyState::kOpen;
  m_Instance->m_EmssStateChanged.notify_all();
}

void MoonlightInstance::SourceListener::OnSourceOpenPending() {
  ClLogMessage("Elementary media stream source state: OpenPending\n");
  std::unique_lock<std::mutex> lock(m_Instance->m_Mutex);
  m_Instance->m_EmssReadyState = EmssReadyState::kOpenPending;
  m_Instance->m_EmssStateChanged.notify_all();
}

void MoonlightInstance::SourceListener::OnSourceClosed() {
  ClLogMessage("Elementary media stream source state: Closed\n");
  std::unique_lock<std::mutex> lock(m_Instance->m_Mutex);
  m_Instance->m_EmssReadyState = EmssReadyState::kClosed;
  m_Instance->m_EmssStateChanged.notify_all();
}

MoonlightInstance::AudioTrackListener::AudioTrackListener(
  MoonlightInstance* instance
) : m_Instance(instance) {}

void MoonlightInstance::AudioTrackListener::OnTrackOpen() {
  ClLogMessage("Audio elementary media track state: Open\n");
  std::unique_lock<std::mutex> lock(m_Instance->m_Mutex);
  m_Instance->m_AudioStarted = true;
  m_Instance->m_EmssAudioStateChanged.notify_all();
}

void MoonlightInstance::AudioTrackListener::OnTrackClosed(samsung::wasm::ElementaryMediaTrack::CloseReason) {
  ClLogMessage("Audio elementary media track state: Closed\n");
  std::unique_lock<std::mutex> lock(m_Instance->m_Mutex);
  m_Instance->m_AudioStarted = false;
}

void MoonlightInstance::AudioTrackListener::OnSessionIdChanged(samsung::wasm::SessionId new_session_id) {
  ClLogMessage("Audio elementary media track state: SessionIdChanged\n");
  std::unique_lock<std::mutex> lock(m_Instance->m_Mutex);
  m_Instance->m_AudioSessionId.store(new_session_id);
}

MoonlightInstance::VideoTrackListener::VideoTrackListener(
  MoonlightInstance* instance
) : m_Instance(instance) {}

void MoonlightInstance::VideoTrackListener::OnTrackOpen() {
  ClLogMessage("Video elementary media track state: Open\n");
  std::unique_lock<std::mutex> lock(m_Instance->m_Mutex);
  m_Instance->m_VideoStarted = true;
  m_Instance->m_EmssVideoStateChanged.notify_all();
  LiRequestIdrFrame();
}

void MoonlightInstance::VideoTrackListener::OnTrackClosed(samsung::wasm::ElementaryMediaTrack::CloseReason) {
  ClLogMessage("Video elementary media track state: Closed\n");
  std::unique_lock<std::mutex> lock(m_Instance->m_Mutex);
  m_Instance->m_VideoStarted = false;
}

void MoonlightInstance::VideoTrackListener::OnSessionIdChanged(samsung::wasm::SessionId new_session_id) {
  ClLogMessage("Video elementary media track state: SessionIdChanged\n");
  std::unique_lock<std::mutex> lock(m_Instance->m_Mutex);
  m_Instance->m_VideoSessionId.store(new_session_id);
}

void MoonlightInstance::DidChangeFocus(bool got_focus) {
  // Request an IDR frame to dump the frame queue that may have
  // built up from the GL pipeline being stalled.
  if (got_focus) {
    LiRequestIdrFrame();
  }
}

bool MoonlightInstance::InitializeRenderingSurface(int width, int height) {
  return true;
}

// Logs why a step of the media pipeline setup stopped waiting, and returns the error to report for it
int MoonlightInstance::MediaSetupWaitFailed(const char* step) {
  // Check whether the connection was cancelled while waiting for the step to complete
  if (g_Instance->m_ConnectionCancelled) {
    ClLogMessage("Connection cancelled during %s wait\n", step);
    return -1;
  }

  ClLogMessage("Timed out after %lld ms during %s wait\n", (long long)kMediaSetupTimeout.count(), step);
  return ERROR_VIDEO_SETUP_FAILED;
}

int MoonlightInstance::StartupVidDecSetup(int videoFormat, int width, int height, int redrawRate, void* context, int drFlags) {
  // Bind the media source to the media element
  g_Instance->m_MediaElement.SetSrc(g_Instance->m_Source.get());
  // Mark the source as attached, so that it gets closed if the connection fails from here on
  g_Instance->m_SourceAttached = true;

  ClLogMessage("Waiting for media element to close...\n");
  // Wait for the media element to close, checking for the Closed state
  if (!g_Instance->WaitFor(&g_Instance->m_EmssStateChanged, [] {
    return g_Instance->m_EmssReadyState == EmssReadyState::kClosed;
  }, kMediaSetupTimeout)) {
    return MediaSetupWaitFailed("initial close");
  }
  ClLogMessage("Media element closed.\n");

  // The Web Audio backend renders the audio itself in platform/audio.js, so the EMSS audio
  // track is only added when the EMSS backend is selected
  if (g_Instance->m_AudioBackend == AudioBackend::Emss) {
    samsung::wasm::ChannelLayout channelLayout; // Selected audio channel layout from audio config
    switch (CHANNEL_COUNT_FROM_AUDIO_CONFIGURATION(g_Instance->m_AudioConfig)) {
      case 2:
        channelLayout = samsung::wasm::ChannelLayout::kStereo; // Audio Channel: Stereo
        ClLogMessage("Selected audio channel layout for Stereo\n");
        break;
      case 6:
        channelLayout = samsung::wasm::ChannelLayout::k5_1; // Audio Channel: 5.1 Surround Sound
        ClLogMessage("Selected audio channel layout for 5.1 Surround Sound\n");
        break;
      case 8:
        channelLayout = samsung::wasm::ChannelLayout::k7_1; // Audio Channel: 7.1 Surround Sound
        ClLogMessage("Selected audio channel layout for 7.1 Surround Sound\n");
        break;
      default:
        ClLogMessage("Unable to select channel layout from audio configuration!\n");
        break;
    }

    auto add_track_result = g_Instance->m_Source->AddTrack(
      samsung::wasm::ElementaryAudioTrackConfig {
        "audio/webm; codecs=\"pcm\"", // Selected audio MIME-type profile
        {}, // Empty extradata
        samsung::wasm::DecodingMode::kHardware, // Hardware decoding mode
        samsung::wasm::SampleFormat::kS16, // 16-bit signed integer sample format
        channelLayout, // Selected audio channel layout
        kSampleRate, // 48 kHz sample rate
      }
    );
    if (add_track_result) {
      g_Instance->m_AudioTrack = std::move(*add_track_result);
      g_Instance->m_AudioTrack.SetListener(&g_Instance->m_AudioTrackListener);
    } else {
      // Fail now, because a track that was never added will never open
      ClLogMessage("The TV rejected the audio track!\n");
      return -1;
    }
  }

  {
    // Store the MIME type corresponding to the selected codec profile and level
    std::vector<std::string> mimetypes;
    // Select the lowest codec level that supports the requested resolution and frame rate
    if (videoFormat & VIDEO_FORMAT_H264) {
      // H.264 level limits are measured in macroblocks, each representing a 16x16 luma region
      const uint64_t mbWidth = (static_cast<uint64_t>(width) + 15) / 16;
      const uint64_t mbHeight = (static_cast<uint64_t>(height) + 15) / 16;
      // Round each dimension up to the next 16-pixel boundary so partial macroblocks are counted
      const uint64_t mbPerFrame = mbWidth * mbHeight;
      const uint64_t mbPerSecond = mbPerFrame * redrawRate;
      // Compare the calculated values against the H.264 level limits
      if (mbPerFrame <= 3600 && mbPerSecond <= 108000) {
        // Level 3.1 supports up to 3,600 macroblocks per frame and 108,000 macroblocks per second
        mimetypes.push_back("video/mp4; codecs=\"avc1.64001F\"");
        ClLogMessage("Video codec profile selected: H.264 High Profile Level 3.1\n");
      } else if (mbPerFrame <= 5120 && mbPerSecond <= 216000) {
        // Level 3.2 supports up to 5,120 macroblocks per frame and 216,000 macroblocks per second
        mimetypes.push_back("video/mp4; codecs=\"avc1.640020\"");
        ClLogMessage("Video codec profile selected: H.264 High Profile Level 3.2\n");
      } else if (mbPerFrame <= 8192 && mbPerSecond <= 245760) {
        // Level 4.1 supports up to 8,192 macroblocks per frame and 245,760 macroblocks per second
        mimetypes.push_back("video/mp4; codecs=\"avc1.640029\"");
        ClLogMessage("Video codec profile selected: H.264 High Profile Level 4.1\n");
      } else if (mbPerFrame <= 8704 && mbPerSecond <= 522240) {
        // Level 4.2 supports up to 8,704 macroblocks per frame and 522,240 macroblocks per second
        mimetypes.push_back("video/mp4; codecs=\"avc1.64002A\"");
        ClLogMessage("Video codec profile selected: H.264 High Profile Level 4.2\n");
      } else if (mbPerFrame <= 22080 && mbPerSecond <= 589824) {
        // Level 5.0 supports up to 22,080 macroblocks per frame and 589,824 macroblocks per second
        mimetypes.push_back("video/mp4; codecs=\"avc1.640032\"");
        ClLogMessage("Video codec profile selected: H.264 High Profile Level 5.0\n");
      } else if (mbPerFrame <= 36864 && mbPerSecond <= 983040) {
        // Level 5.1 supports up to 36,864 macroblocks per frame and 983,040 macroblocks per second
        mimetypes.push_back("video/mp4; codecs=\"avc1.640033\"");
        ClLogMessage("Video codec profile selected: H.264 High Profile Level 5.1\n");
      } else if (mbPerFrame <= 36864 && mbPerSecond <= 2073600) {
        // Level 5.2 supports up to 36,864 macroblocks per frame and 2,073,600 macroblocks per second
        mimetypes.push_back("video/mp4; codecs=\"avc1.640034\"");
        ClLogMessage("Video codec profile selected: H.264 High Profile Level 5.2\n");
      } else if (mbPerFrame <= 139264 && mbPerSecond <= 4177920) {
        // Level 6.0 supports up to 139,264 macroblocks per frame and 4,177,920 macroblocks per second
        mimetypes.push_back("video/mp4; codecs=\"avc1.64003C\"");
        ClLogMessage("Video codec profile selected: H.264 High Profile Level 6.0\n");
      } else {
        ClLogMessage("Unsupported H.264 resolution or frame rate: %dx%d at %d FPS\n", width, height, redrawRate);
        return ERROR_VIDEO_SETUP_FAILED;
      }
    } else if (videoFormat & VIDEO_FORMAT_H265) {
      // HEVC level limits are measured in luma samples per picture size and per display rate
      const uint64_t lumaSamplesPerFrame = static_cast<uint64_t>(width) * height;
      const uint64_t lumaSamplesPerSecond = lumaSamplesPerFrame * redrawRate;
      // Compare the calculated values against the HEVC Main profile level limits
      if (lumaSamplesPerFrame <= 552960 && lumaSamplesPerSecond <= 16588800) {
        // Level 3.0 supports up to 552,960 luma samples per frame and 16,588,800 per second
        mimetypes.push_back("video/mp4; codecs=\"hev1.1.6.L90.B0\"");
        ClLogMessage("Video codec profile selected: HEVC Main Level 3.0\n");
      } else if (lumaSamplesPerFrame <= 983040 && lumaSamplesPerSecond <= 33177600) {
        // Level 3.1 supports up to 983,040 luma samples per frame and 33,177,600 per second.
        mimetypes.push_back("video/mp4; codecs=\"hev1.1.6.L93.B0\"");
        ClLogMessage("Video codec profile selected: HEVC Main Level 3.1\n");
      } else if (lumaSamplesPerFrame <= 2228224 && lumaSamplesPerSecond <= 66846720) {
        // Level 4.0 supports up to 2,228,224 luma samples per frame and 66,846,720 per second
        mimetypes.push_back("video/mp4; codecs=\"hev1.1.6.L120.B0\"");
        ClLogMessage("Video codec profile selected: HEVC Main Level 4.0\n");
      } else if (lumaSamplesPerFrame <= 2228224 && lumaSamplesPerSecond <= 133693440) {
        // Level 4.1 supports up to 2,228,224 luma samples per frame and 133,693,440 per second
        mimetypes.push_back("video/mp4; codecs=\"hev1.1.6.L123.B0\"");
        ClLogMessage("Video codec profile selected: HEVC Main Level 4.1\n");
      } else if (lumaSamplesPerFrame <= 8912896 && lumaSamplesPerSecond <= 267386880) {
        // Level 5.0 supports up to 8,912,896 luma samples per frame and 267,386,880 per second
        mimetypes.push_back("video/mp4; codecs=\"hev1.1.6.L150.B0\"");
        ClLogMessage("Video codec profile selected: HEVC Main Level 5.0\n");
      } else if (lumaSamplesPerFrame <= 8912896 && lumaSamplesPerSecond <= 534773760) {
        // Level 5.1 supports up to 8,912,896 luma samples per frame and 534,773,760 per second
        mimetypes.push_back("video/mp4; codecs=\"hev1.1.6.L153.B0\"");
        ClLogMessage("Video codec profile selected: HEVC Main Level 5.1\n");
      } else if (lumaSamplesPerFrame <= 8912896 && lumaSamplesPerSecond <= 1069547520) {
        // Level 5.2 supports up to 8,912,896 luma samples per frame and 1,069,547,520 per second
        mimetypes.push_back("video/mp4; codecs=\"hev1.1.6.L156.B0\"");
        ClLogMessage("Video codec profile selected: HEVC Main Level 5.2\n");
      } else {
        ClLogMessage("Unsupported HEVC resolution or frame rate: %dx%d at %d FPS\n", width, height, redrawRate);
        return ERROR_VIDEO_SETUP_FAILED;
      }
    } else if (videoFormat & VIDEO_FORMAT_H265_MAIN10) {
      // HEVC Main10 level limits are measured in luma samples per picture size and per display rate
      const uint64_t lumaSamplesPerFrame = static_cast<uint64_t>(width) * height;
      const uint64_t lumaSamplesPerSecond = lumaSamplesPerFrame * redrawRate;
      // Compare the calculated values against the HEVC Main10 profile level limits
      if (lumaSamplesPerFrame <= 552960 && lumaSamplesPerSecond <= 16588800) {
        // Level 3.0 supports up to 552,960 luma samples per frame and 16,588,800 per second
        mimetypes.push_back("video/mp4; codecs=\"hev1.2.4.L90.B0\"");
        ClLogMessage("Video codec profile selected: HEVC Main10 Level 3.0\n");
      } else if (lumaSamplesPerFrame <= 983040 && lumaSamplesPerSecond <= 33177600) {
        // Level 3.1 supports up to 983,040 luma samples per frame and 33,177,600 per second.
        mimetypes.push_back("video/mp4; codecs=\"hev1.2.4.L93.B0\"");
        ClLogMessage("Video codec profile selected: HEVC Main10 Level 3.1\n");
      } else if (lumaSamplesPerFrame <= 2228224 && lumaSamplesPerSecond <= 66846720) {
        // Level 4.0 supports up to 2,228,224 luma samples per frame and 66,846,720 per second
        mimetypes.push_back("video/mp4; codecs=\"hev1.2.4.L120.B0\"");
        ClLogMessage("Video codec profile selected: HEVC Main10 Level 4.0\n");
      } else if (lumaSamplesPerFrame <= 2228224 && lumaSamplesPerSecond <= 133693440) {
        // Level 4.1 supports up to 2,228,224 luma samples per frame and 133,693,440 per second
        mimetypes.push_back("video/mp4; codecs=\"hev1.2.4.L123.B0\"");
        ClLogMessage("Video codec profile selected: HEVC Main10 Level 4.1\n");
      } else if (lumaSamplesPerFrame <= 8912896 && lumaSamplesPerSecond <= 267386880) {
        // Level 5.0 supports up to 8,912,896 luma samples per frame and 267,386,880 per second
        mimetypes.push_back("video/mp4; codecs=\"hev1.2.4.L150.B0\"");
        ClLogMessage("Video codec profile selected: HEVC Main10 Level 5.0\n");
      } else if (lumaSamplesPerFrame <= 8912896 && lumaSamplesPerSecond <= 534773760) {
        // Level 5.1 supports up to 8,912,896 luma samples per frame and 534,773,760 per second
        mimetypes.push_back("video/mp4; codecs=\"hev1.2.4.L153.B0\"");
        ClLogMessage("Video codec profile selected: HEVC Main10 Level 5.1\n");
      } else if (lumaSamplesPerFrame <= 8912896 && lumaSamplesPerSecond <= 1069547520) {
        // Level 5.2 supports up to 8,912,896 luma samples per frame and 1,069,547,520 per second
        mimetypes.push_back("video/mp4; codecs=\"hev1.2.4.L156.B0\"");
        ClLogMessage("Video codec profile selected: HEVC Main10 Level 5.2\n");
      } else {
        ClLogMessage("Unsupported HEVC Main10 resolution or frame rate: %dx%d at %d FPS\n", width, height, redrawRate);
        return ERROR_VIDEO_SETUP_FAILED;
      }
    } else if (videoFormat & VIDEO_FORMAT_AV1_MAIN8) {
      // AV1 level limits are measured in luma samples per picture size and per display rate
      const uint64_t lumaSamplesPerFrame = static_cast<uint64_t>(width) * height;
      const uint64_t lumaSamplesPerSecond = lumaSamplesPerFrame * redrawRate;
      // Compare the calculated values against the AV1 Main profile level limits
      if (lumaSamplesPerFrame <= 665856 && lumaSamplesPerSecond <= 19975680) {
        // Level 3.0 supports up to 665,856 luma samples per frame and 19,975,680 per second
        mimetypes.push_back("video/mp4; codecs=\"av01.0.04M.08\"");
        ClLogMessage("Video codec profile selected: AV1 Main Level 3.0\n");
      } else if (lumaSamplesPerFrame <= 1065024 && lumaSamplesPerSecond <= 31950720) {
        // Level 3.1 supports up to 1,065,024 luma samples per frame and 31,950,720 per second
        mimetypes.push_back("video/mp4; codecs=\"av01.0.05M.08\"");
        ClLogMessage("Video codec profile selected: AV1 Main Level 3.1\n");
      } else if (lumaSamplesPerFrame <= 2359296 && lumaSamplesPerSecond <= 70778880) {
        // Level 4.0 supports up to 2,359,296 luma samples per frame and 70,778,880 per second
        mimetypes.push_back("video/mp4; codecs=\"av01.0.08M.08\"");
        ClLogMessage("Video codec profile selected: AV1 Main Level 4.0\n");
      } else if (lumaSamplesPerFrame <= 2359296 && lumaSamplesPerSecond <= 141557760) {
        // Level 4.1 supports up to 2,359,296 luma samples per frame and 141,557,760 per second
        mimetypes.push_back("video/mp4; codecs=\"av01.0.09M.08\"");
        ClLogMessage("Video codec profile selected: AV1 Main Level 4.1\n");
      } else if (lumaSamplesPerFrame <= 8912896 && lumaSamplesPerSecond <= 267386880) {
        // Level 5.0 supports up to 8,912,896 luma samples per frame and 267,386,880 per second
        mimetypes.push_back("video/mp4; codecs=\"av01.0.12M.08\"");
        ClLogMessage("Video codec profile selected: AV1 Main Level 5.0\n");
      } else if (lumaSamplesPerFrame <= 8912896 && lumaSamplesPerSecond <= 534773760) {
        // Level 5.1 supports up to 8,912,896 luma samples per frame and 534,773,760 per second
        mimetypes.push_back("video/mp4; codecs=\"av01.0.13M.08\"");
        ClLogMessage("Video codec profile selected: AV1 Main Level 5.1\n");
      } else if (lumaSamplesPerFrame <= 8912896 && lumaSamplesPerSecond <= 1069547520) {
        // Level 5.2 supports up to 8,912,896 luma samples per frame and 1,069,547,520 per second
        mimetypes.push_back("video/mp4; codecs=\"av01.0.14M.08\"");
        ClLogMessage("Video codec profile selected: AV1 Main Level 5.2\n");
      } else {
        ClLogMessage("Unsupported AV1 resolution or frame rate: %dx%d at %d FPS\n", width, height, redrawRate);
        return ERROR_VIDEO_SETUP_FAILED;
      }
    } else if (videoFormat & VIDEO_FORMAT_AV1_MAIN10) {
      // AV1 Main10 level limits are measured in luma samples per picture size and per display rate
      const uint64_t lumaSamplesPerFrame = static_cast<uint64_t>(width) * height;
      const uint64_t lumaSamplesPerSecond = lumaSamplesPerFrame * redrawRate;
      // Compare the calculated values against the AV1 Main10 profile level limits
      if (lumaSamplesPerFrame <= 665856 && lumaSamplesPerSecond <= 19975680) {
        // Level 3.0 supports up to 665,856 luma samples per frame and 19,975,680 per second
        mimetypes.push_back("video/mp4; codecs=\"av01.0.04M.10\"");
        ClLogMessage("Video codec profile selected: AV1 Main10 Level 3.0\n");
      } else if (lumaSamplesPerFrame <= 1065024 && lumaSamplesPerSecond <= 31950720) {
        // Level 3.1 supports up to 1,065,024 luma samples per frame and 31,950,720 per second
        mimetypes.push_back("video/mp4; codecs=\"av01.0.05M.10\"");
        ClLogMessage("Video codec profile selected: AV1 Main10 Level 3.1\n");
      } else if (lumaSamplesPerFrame <= 2359296 && lumaSamplesPerSecond <= 70778880) {
        // Level 4.0 supports up to 2,359,296 luma samples per frame and 70,778,880 per second
        mimetypes.push_back("video/mp4; codecs=\"av01.0.08M.10\"");
        ClLogMessage("Video codec profile selected: AV1 Main10 Level 4.0\n");
      } else if (lumaSamplesPerFrame <= 2359296 && lumaSamplesPerSecond <= 141557760) {
        // Level 4.1 supports up to 2,359,296 luma samples per frame and 141,557,760 per second
        mimetypes.push_back("video/mp4; codecs=\"av01.0.09M.10\"");
        ClLogMessage("Video codec profile selected: AV1 Main10 Level 4.1\n");
      } else if (lumaSamplesPerFrame <= 8912896 && lumaSamplesPerSecond <= 267386880) {
        // Level 5.0 supports up to 8,912,896 luma samples per frame and 267,386,880 per second
        mimetypes.push_back("video/mp4; codecs=\"av01.0.12M.10\"");
        ClLogMessage("Video codec profile selected: AV1 Main10 Level 5.0\n");
      } else if (lumaSamplesPerFrame <= 8912896 && lumaSamplesPerSecond <= 534773760) {
        // Level 5.1 supports up to 8,912,896 luma samples per frame and 534,773,760 per second
        mimetypes.push_back("video/mp4; codecs=\"av01.0.13M.10\"");
        ClLogMessage("Video codec profile selected: AV1 Main10 Level 5.1\n");
      } else if (lumaSamplesPerFrame <= 8912896 && lumaSamplesPerSecond <= 1069547520) {
        // Level 5.2 supports up to 8,912,896 luma samples per frame and 1,069,547,520 per second
        mimetypes.push_back("video/mp4; codecs=\"av01.0.14M.10\"");
        ClLogMessage("Video codec profile selected: AV1 Main10 Level 5.2\n");
      } else {
        ClLogMessage("Unsupported AV1 Main10 resolution or frame rate: %dx%d at %d FPS\n", width, height, redrawRate);
        return ERROR_VIDEO_SETUP_FAILED;
      }
    } else {
      ClLogMessage("Failed to select video format: (videoFormat=0x%x)\n", videoFormat);
      return ERROR_VIDEO_SETUP_FAILED;
    }

    bool trackAdded = false;
    // Try adding a video track using the selected codec MIME type
    for (const std::string& mimetype : mimetypes) {
      ClLogMessage("Applying mimetype: %s\n", mimetype.c_str());
      auto add_track_result = g_Instance->m_Source->AddTrack(
        samsung::wasm::ElementaryVideoTrackConfig {
          mimetype, // Selected video MIME-type profile
          {}, // Empty extradata
          samsung::wasm::DecodingMode::kHardware, // Hardware decoding mode
          static_cast<uint32_t>(width), // Width of the video resolution
          static_cast<uint32_t>(height), // Height of the video resolution
          static_cast<uint32_t>(redrawRate), // Framerate numerator
          1, // Framerate denominator
        }
      );
      // Check whether the TV accepted the requested video track configuration
      if (add_track_result) {
        g_Instance->m_VideoTrack = std::move(*add_track_result);
        g_Instance->m_VideoTrack.SetListener(&g_Instance->m_VideoTrackListener);
        trackAdded = true;
        break;
      } else {
        // Fail now, because a track that was never added will never open
        ClLogMessage("The TV rejected the video track (%s, %dx%d at %d FPS)!\n", mimetype.c_str(), width, height, redrawRate);
        return ERROR_VIDEO_SETUP_FAILED;
      }
    }
    // Ensure that a video track was successfully added
    if (!trackAdded) {
      ClLogMessage("No usable video track configuration was accepted!\n");
      return ERROR_VIDEO_SETUP_FAILED;
    }
  }

  ClLogMessage("Opening media source...\n");
  g_Instance->m_Source->Open([](EmssOperationResult){});
  // Wait for the media source to open, checking for the OpenPending or Open state
  if (!g_Instance->WaitFor(&g_Instance->m_EmssStateChanged, [] {
    return g_Instance->m_EmssReadyState == EmssReadyState::kOpenPending || g_Instance->m_EmssReadyState == EmssReadyState::kOpen;
  }, kMediaSetupTimeout)) {
    return MediaSetupWaitFailed("open");
  }
  ClLogMessage("Media source opened.\n");

  ClLogMessage("Starting media playback...\n");
  g_Instance->m_MediaElement.Play([](EmssOperationResult err) {
    if (err != EmssOperationResult::kSuccess) {
      ClLogMessage("Failed to start playback.\n");
    } else {
      ClLogMessage("Playback started successfully.\n");
    }
  });

  ClLogMessage("Waiting for audio and video streams to start...\n");
  // Only the EMSS backend opens an audio track, so the Web Audio backend has nothing to wait for
  if (g_Instance->m_AudioBackend == AudioBackend::Emss) {
    // Wait for the audio state changes, then load the audio track
    if (!g_Instance->WaitFor(&g_Instance->m_EmssAudioStateChanged, [] {
      return g_Instance->m_AudioStarted.load();
    }, kMediaSetupTimeout)) {
      return MediaSetupWaitFailed("audio start");
    }
  }
  // Wait for the video state changes, then load the video track
  if (!g_Instance->WaitFor(&g_Instance->m_EmssVideoStateChanged, [] {
    return g_Instance->m_VideoStarted.load();
  }, kMediaSetupTimeout)) {
    return MediaSetupWaitFailed("video start");
  }
  ClLogMessage("Audio and video streams started.\n");

  return 0;
}

int MoonlightInstance::VidDecSetup(int videoFormat, int width, int height, int redrawRate, void* context, int drFlags) {
  ClLogMessage("Starting video decoding setup...\n");

  // Resize the decode buffer based on initial decode buffer length
  s_DecodeBuffer.resize(INITIAL_DECODE_BUFFER_LEN);

  // Set the video format, video resolution and video frame rate based on the input parameters
  s_VideoFormat = videoFormat;
  s_Width = width;
  s_Height = height;
  s_Framerate = redrawRate;

  // Calculate frame duration from the frame rate
  s_frameDuration = TimeStamp(1.0 / (float)redrawRate);

  // Initialize the packet presentation timestamp
  s_pktPts = 0s;
  s_ptsDiff = 0s;
  s_lastSec = 0s;

  // Flag indicating whether this is the first frame of video to be decoded
  s_hasFirstFrame = false;

  // Set the frame pacing flag based on instance configuration
  s_FramePacingEnabled = g_Instance->m_FramePacingEnabled;

  // Preallocate space for the performance stats string
  s_StatString.resize(1000);

  // Clear active window video statistics to start fresh
  memset(&m_ActiveWndVideoStats, 0, sizeof(m_ActiveWndVideoStats));

  // Clear last window video statistics from previous session
  memset(&m_LastWndVideoStats, 0, sizeof(m_LastWndVideoStats));

  // Reset global video statistics for new decoding session
  memset(&m_GlobalVideoStats, 0, sizeof(m_GlobalVideoStats));

  // Reset last frame number to prevent massive integer underflow on subsequent streams
  m_LastFrameNumber = 0;

  // Reset the received byte count so the bitrate doesn't include data from a previous stream
  totalBytes = 0;

  // Ensure that StartupVidDecSetup is called every time when VidDecSetup is invoked to reinitialize the media pipeline
  int initVidDec = StartupVidDecSetup(videoFormat, width, height, redrawRate, context, drFlags);

  // Check and handle errors from video decoding configuration and propagating failures
  if (initVidDec != 0) {
    ClLogMessage("Initialization of video decoding configuration failed: %d\n", initVidDec);
    return initVidDec;
  }

  return DR_OK;
}

void MoonlightInstance::VidDecCleanup(void) {
  ClLogMessage("Starting video decoding cleanup...\n");

  // Clear the decode buffer
  s_DecodeBuffer.clear();

  // Shrink the decode buffer to fit its contents
  s_DecodeBuffer.shrink_to_fit();
}

int MoonlightInstance::VidDecSubmitDecodeUnit(PDECODE_UNIT decodeUnit) {
  // Check if video playback has started
  if (!g_Instance->m_VideoStarted) {
    // Indicate that video playback has started
    return DR_OK;
  }

  // Declare variables for entry data, offset, and total length
  PLENTRY entry;
  unsigned int offset;
  unsigned int totalLength;

  // Build one packet from multiple data chunks
  totalLength = decodeUnit->fullLength;

  // Check if the frame type from the decoding unit is IDR frame
  if (decodeUnit->frameType == FRAME_TYPE_IDR) {
    // Add some extra space in case we need to do an SPS fixup
    totalLength += MAX_SPS_EXTRA_SIZE;
  }

  // Ensure the decode buffer is large enough to hold the full packet
  if (totalLength > s_DecodeBuffer.size()) {
    // Resize decode buffer to accommodate the larger data
    s_DecodeBuffer.resize(totalLength);
  }

  // Initialize the entry pointer to the start of the buffer list
  entry = decodeUnit->bufferList;

  // Initialize the offset to 0 before starting to copy data
  offset = 0;

  // Iterate through the buffer list of video data entries
  while (entry != NULL) {
    // Copy the data of the current entry to the decode buffer at the specified offset
    memcpy(&s_DecodeBuffer[offset], entry->data, entry->length);
    // Update the offset based on the length of the copied data
    offset += entry->length;
    // Move to the next entry in the buffer list
    entry = entry->next;
  }

  // Get the current time
  auto now = std::chrono::steady_clock::now();

  // Check if this is the first video frame
  if (!s_hasFirstFrame) {
    // Record the time of the first frame
    s_firstAppend = std::chrono::steady_clock::now();
    // Update the flag to indicate that the first frame has been processed
    s_hasFirstFrame = true;
  }

  // Calculate the start of the pacing duration in microseconds
  uint64_t pacingStart = LiGetMicroseconds();

  // Check if the frame pacing is enabled
  if (s_FramePacingEnabled) {
    // Calculate the time elapsed since the first frame
    TimeStamp fromStart = now - s_firstAppend;
    // Wait until the packet timestamp is within the frame time margin
    while (s_pktPts > fromStart - s_ptsDiff + kFrameTimeMargin) {
      // Calculate the remaining wait time until the packet timestamp is within the frame time margin
      TimeStamp waitTime = s_pktPts - (fromStart - s_ptsDiff + kFrameTimeMargin);
      // Sleep through most of the wait to free up the CPU for the other streaming threads,
      // and only spin for the final stretch in case the sleep wakes up late
      if (waitTime > kPacingSpinTime) {
        usleep(std::chrono::duration_cast<std::chrono::microseconds>(waitTime - kPacingSpinTime).count());
      }
      // Update the current time and recalculate the elapsed time
      now = std::chrono::steady_clock::now();
      fromStart = now - s_firstAppend;
    }
    // Synchronize packet presentation timing every time window
    if (fromStart > s_lastSec + kTimeWindow) {
      // Update the last second to the current time plus the time window
      s_lastSec += kTimeWindow;
      // Update the time difference to synchronize with the packet presentation time
      s_ptsDiff = fromStart - s_pktPts;
    }
  }

  // Update the timestamp of the last packet append
  s_lastTime = now;

  // Calculate the end of the pacing duration in microseconds
  uint64_t pacingEnd = LiGetMicroseconds();

  // Measure total pacer time based on calculated pacing duration
  m_ActiveWndVideoStats.totalPacerTimeUs += (pacingEnd - pacingStart);

  // Track the total number of bytes received by the decoding unit
  totalBytes += decodeUnit->fullLength;

  // Start performance stats collection if this is the first frame
  if (!m_LastFrameNumber) {
    // Record the timestamp when measurement started
    m_ActiveWndVideoStats.measurementStartUs = LiGetMicroseconds();
    m_LastFrameNumber = decodeUnit->frameNumber;
  } else {
    // Any frame number greater than the last frame number + 1 represents a dropped frame
    m_ActiveWndVideoStats.networkDroppedFrames += decodeUnit->frameNumber - (m_LastFrameNumber + 1);
    m_ActiveWndVideoStats.totalFrames += decodeUnit->frameNumber - (m_LastFrameNumber + 1);
    m_LastFrameNumber = decodeUnit->frameNumber;
  }

  // Get the current time in microseconds to check whether the stats window has elapsed
  uint64_t nowUs = LiGetMicroseconds();

  // Flip performance stats windows roughly every second
  if (nowUs > m_ActiveWndVideoStats.measurementStartUs + 1000000) {
    // Update performance stats overlay if it's enabled
    if (g_Instance->m_PerformanceStatsEnabled == true) {
      // Create a container to hold aggregated stats for display
      VIDEO_STATS lastTwoWndStats = {};
      // Calculate the bitrate in megabits per second from the bytes received over the actual length of this window
      lastTwoWndStats.videoMegabitsPerSec = (totalBytes * 8.0) / (nowUs - m_ActiveWndVideoStats.measurementStartUs);
      // Add last window and current window to the aggregated stats
      AddVideoStats(m_LastWndVideoStats, lastTwoWndStats);
      AddVideoStats(m_ActiveWndVideoStats, lastTwoWndStats);
      // Convert the aggregated stats to a display string
      FormatVideoStats(lastTwoWndStats, s_StatString.data(), s_StatString.length());
      // Send the formatted stats string to the JS frontend for overlay display
      PostToJs(std::string("StatMsg: ") + s_StatString.data());
      // Clear the stats string buffer for the next use
      std::fill(s_StatString.begin(), s_StatString.end(), 0);
    }
    // Reset byte count for the next measurement interval, even while the overlay is hidden,
    // so that enabling the overlay mid-stream doesn't report every byte since the stream started
    totalBytes = 0;
    // Accumulate active window stats into global stats for overall tracking
    AddVideoStats(m_ActiveWndVideoStats, m_GlobalVideoStats);
    // Move current active stats to last window stats and reset active window stats for new interval
    memcpy(&m_LastWndVideoStats, &m_ActiveWndVideoStats, sizeof(m_ActiveWndVideoStats));
    memset(&m_ActiveWndVideoStats, 0, sizeof(m_ActiveWndVideoStats));
    m_ActiveWndVideoStats.measurementStartUs = LiGetMicroseconds();
  }

  // Update min host processing latency if a valid value was provided
  if (decodeUnit->frameHostProcessingLatency != 0) {
    // Take the minimum of current min latency and new latency
    if (m_ActiveWndVideoStats.minHostProcessingLatency != 0) {
      m_ActiveWndVideoStats.minHostProcessingLatency = MIN(m_ActiveWndVideoStats.minHostProcessingLatency, decodeUnit->frameHostProcessingLatency);
    } else {
      m_ActiveWndVideoStats.minHostProcessingLatency = decodeUnit->frameHostProcessingLatency;
    }
    // Count how many frames included host processing latency data
    m_ActiveWndVideoStats.framesWithHostProcessingLatency += 1;
  }

  // Update max and total host processing latency
  m_ActiveWndVideoStats.maxHostProcessingLatency = MAX(m_ActiveWndVideoStats.maxHostProcessingLatency, decodeUnit->frameHostProcessingLatency);
  m_ActiveWndVideoStats.totalHostProcessingLatency += decodeUnit->frameHostProcessingLatency;

  // Count the received frame and increment total frames
  m_ActiveWndVideoStats.receivedFrames++;
  m_ActiveWndVideoStats.totalFrames++;

  // Create an ElementaryMediaPacket and start decoding with the decoded video data
  samsung::wasm::ElementaryMediaPacket pkt {
    s_pktPts, // presentation timestamp
    s_pktPts, // decoding timestamp
    s_frameDuration, // packet duration
    decodeUnit->frameType == FRAME_TYPE_IDR, // packet of frame type
    offset, // packet size
    s_DecodeBuffer.data(), // pointer to packet payload
    s_Width, // packet of width
    s_Height, // packet of height
    s_Framerate, // packet of framerate numerator
    1, // packet of framerate denominator
    g_Instance->m_VideoSessionId.load() // session identifier
  };

  // Track total time spent reassembling and decoding this frame
  m_ActiveWndVideoStats.totalReassemblyTimeUs += (uint64_t)MAX(0, (int64_t)(decodeUnit->enqueueTimeUs - decodeUnit->receiveTimeUs));
  m_ActiveWndVideoStats.totalDecodeTimeUs += (uint64_t)MAX(0, (int64_t)(LiGetMicroseconds() - decodeUnit->enqueueTimeUs));
  m_ActiveWndVideoStats.decodedFrames++;

  // Calculate time before rendering
  uint64_t beforeRender = LiGetMicroseconds();

  // Attempt to append the packet to the video track for rendering
  if (g_Instance->m_VideoTrack.AppendPacket(pkt)) {
    // Calculate time after rendering
    uint64_t afterRender = LiGetMicroseconds();
    // Increment packet timestamp for next frame
    s_pktPts += s_frameDuration;
    // Track total render time and count rendered frames
    m_ActiveWndVideoStats.totalRenderTimeUs += (afterRender - beforeRender);
    m_ActiveWndVideoStats.renderedFrames++;
  } else {
    ClLogMessage("Appending video packet failed\n");
    return DR_NEED_IDR;
  }

  return DR_OK;
}

void MoonlightInstance::AddVideoStats(VIDEO_STATS& src, VIDEO_STATS& dst) {
  // Accumulate video stats from src into dst for aggregated metrics
  dst.receivedFrames += src.receivedFrames;
  dst.decodedFrames += src.decodedFrames;
  dst.renderedFrames += src.renderedFrames;
  dst.totalFrames += src.totalFrames;
  dst.networkDroppedFrames += src.networkDroppedFrames;
  dst.totalReassemblyTimeUs += src.totalReassemblyTimeUs;
  dst.totalDecodeTimeUs += src.totalDecodeTimeUs;
  dst.totalPacerTimeUs += src.totalPacerTimeUs;
  dst.totalRenderTimeUs += src.totalRenderTimeUs;

  // Update minimum host processing latency if it's not set or if the source has a valid smaller value
  if (dst.minHostProcessingLatency == 0) {
    dst.minHostProcessingLatency = src.minHostProcessingLatency;
  } else if (src.minHostProcessingLatency != 0) {
    dst.minHostProcessingLatency = MIN(dst.minHostProcessingLatency, src.minHostProcessingLatency);
  }

  // Update the maximum host processing latency if the current source value is higher
  dst.maxHostProcessingLatency = MAX(dst.maxHostProcessingLatency, src.maxHostProcessingLatency);
  dst.totalHostProcessingLatency += src.totalHostProcessingLatency;
  dst.framesWithHostProcessingLatency += src.framesWithHostProcessingLatency;

  // Attempt to retrieve the latest estimated RTT and variance
  if (!LiGetEstimatedRttInfo(&dst.lastRtt, &dst.lastRttVariance)) {
    // Set RTTs to 0 if unavailable
    dst.lastRtt = 0;
    dst.lastRttVariance = 0;
  } else {
    // Our logic to determine if RTT is valid depends on us never
    // getting an RTT of 0. ENet currently ensures RTTs are >= 1.
    assert(dst.lastRtt > 0);
  }

  // Initialize the measurement start point if this is the first video stat window
  if (!dst.measurementStartUs) {
    dst.measurementStartUs = src.measurementStartUs;
  }

  // Ensure the global measurement timestamp has already started first
  assert(dst.measurementStartUs <= src.measurementStartUs);

  // Compute frames per second metrics for various stages of the video pipeline
  double timeDiffSecs = (double)(LiGetMicroseconds() - dst.measurementStartUs) / 1000000.0;
  dst.totalFps = (double)dst.totalFrames / timeDiffSecs;
  dst.receivedFps = (double)dst.receivedFrames / timeDiffSecs;
  dst.decodedFps = (double)dst.decodedFrames / timeDiffSecs;
  dst.renderedFps = (double)dst.renderedFrames / timeDiffSecs;
}

void MoonlightInstance::FormatVideoStats(VIDEO_STATS& stats, char* output, int length) {
  int ret;
  int offset = 0;
  const char* codecString;

  // Start with an empty string
  output[offset] = 0;

  // Determine the video format being used and assign a readable string
  switch (s_VideoFormat) {
    case VIDEO_FORMAT_H264: // H.264 codec
      codecString = "H.264";
      break;
    case VIDEO_FORMAT_H265: // HEVC codec
      codecString = "HEVC";
      break;
    case VIDEO_FORMAT_H265_MAIN10: // HEVC Main10 codec
      if (LiGetCurrentHostDisplayHdrMode()) {
        codecString = "HEVC 10-bit HDR";
      } else {
        codecString = "HEVC 10-bit SDR";
      }
      break;
    case VIDEO_FORMAT_AV1_MAIN8: // AV1 codec
      codecString = "AV1";
      break;
    case VIDEO_FORMAT_AV1_MAIN10: // AV1 Main10 codec
      if (LiGetCurrentHostDisplayHdrMode()) {
        codecString = "AV1 10-bit HDR";
      } else {
        codecString = "AV1 10-bit SDR";
      }
      break;
    default: // Unknown codec
      assert(false);
      codecString = "UNKNOWN";
      break;
  }

  // If there is a meaningful received frame rate, print basic stream info
  if (stats.receivedFps > 0) {
    if (codecString != nullptr) {
      // Print video resolution, frame rate, and codec name
      ret = snprintf(
        &output[offset], length - offset,
        "Video stream: %dx%d %.2f FPS (Codec: %s)\n",
        s_Width, s_Height, stats.totalFps, codecString
      );
      // Abort if string formatting failed or buffer overflowed
      if (ret < 0 || ret >= length - offset) {
        assert(false);
        return;
      }
      offset += ret;
    }

    // Print frame rates at various stages of the pipeline
    ret = snprintf(
      &output[offset], length - offset,
      "Incoming frame rate from network: %.2f FPS\n"
      "Decoding frame rate: %.2f FPS\n"
      "Rendering frame rate: %.2f FPS\n"
      "Incoming bitrate from network: %.2f Mbps\n",
      stats.receivedFps, stats.decodedFps, stats.renderedFps, stats.videoMegabitsPerSec
    );
    // Abort if string formatting failed or buffer overflowed
    if (ret < 0 || ret >= length - offset) {
      assert(false);
      return;
    }
    offset += ret;
  }

  // Only display host processing latency if latency data exists
  if (stats.framesWithHostProcessingLatency > 0) {
    // Print min, max, and average host processing latency
    ret = snprintf(
      &output[offset], length - offset,
      "Host processing latency min/max/average: %.1f/%.1f/%.1f ms\n",
      (float)stats.minHostProcessingLatency / 10, (float)stats.maxHostProcessingLatency / 10,
      (float)stats.totalHostProcessingLatency / 10 / stats.framesWithHostProcessingLatency
    );
    // Abort if string formatting failed or buffer overflowed
    if (ret < 0 || ret >= length - offset) {
      assert(false);
      return;
    }
    offset += ret;
  }

  // Show remaining statistics only if some frames have been rendered
  if (stats.renderedFrames != 0) {
    char rttString[32];
    // Format the round-trip time string
    if (stats.lastRtt != 0) {
      // Print the last RTT including variance
      snprintf(
        rttString, sizeof(rttString),
        "%u ms (variance: %u ms)",
        stats.lastRtt, stats.lastRttVariance
      );
    } else {
      // Otherwise, print as "N/A" if RTT is unavailable
      snprintf(rttString, sizeof(rttString), "N/A");
    }

    // Print detailed drop rates and timing statistics
    ret = snprintf(
      &output[offset], length - offset,
      "Frames dropped by your network connection: %.2f%%\n"
      "Average network latency: %s\n"
      "Average decoding time: %.2f ms\n"
      "Average frame queue delay: %.2f ms\n"
      "Average rendering time: %.2f ms\n",
      (float)stats.networkDroppedFrames / stats.totalFrames * 100,
      rttString,
      (double)(stats.totalDecodeTimeUs / 1000.0) / stats.decodedFrames,
      (double)(stats.totalPacerTimeUs / 1000.0) / stats.renderedFrames,
      (double)(stats.totalRenderTimeUs / 1000.0) / stats.renderedFrames
    );
    // Abort if string formatting failed or buffer overflowed
    if (ret < 0 || ret >= length - offset) {
      assert(false);
      return;
    }
    offset += ret;
  }
}

void MoonlightInstance::TogglePerformanceStats() {
  // Toggle the performance stats overlay flag
  m_PerformanceStatsEnabled = !m_PerformanceStatsEnabled;

  // Notify the JS code that performance stats overlay is enabled or disabled
  if (m_PerformanceStatsEnabled) {
    PostToJs(std::string("StatMsg: ") + s_StatString.data());
  } else {
    PostToJs(std::string("NoStatMsg: "));
  }
}

bool MoonlightInstance::WaitFor(std::condition_variable* variable, std::function<bool()> condition, std::chrono::milliseconds timeout) {
  std::unique_lock<std::mutex> lock(m_Mutex);
  variable->wait_for(lock, timeout, [&]() { return m_ConnectionCancelled.load() || condition(); });
  // Report whether the condition was met, rather than the connection being cancelled or the wait timing out
  return !m_ConnectionCancelled.load() && condition();
}

DECODER_RENDERER_CALLBACKS MoonlightInstance::s_DrCallbacks = {
  .setup = MoonlightInstance::VidDecSetup,
  .cleanup = MoonlightInstance::VidDecCleanup,
  .submitDecodeUnit = MoonlightInstance::VidDecSubmitDecodeUnit,
  .capabilities = CAPABILITY_SLICES_PER_FRAME(4),
};
