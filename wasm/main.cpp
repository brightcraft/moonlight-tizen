#include "moonlight_wasm.hpp"

#include <pthread.h>
#include <stdio.h>
#include <string.h>
#include <unistd.h>

#include <pairing.h>
#include <iostream>

extern char* g_UniqueId;

#include <emscripten.h>
#include <emscripten/html5.h>

#include <openssl/evp.h>
#include <openssl/rand.h>

#include <netinet/in.h>
#include <sys/socket.h>
#include <arpa/inet.h>

// Requests the Wasm module to connect to the specified server
#define MSG_START_REQUEST "startRequest"
// Requests the Wasm module to stop streaming
#define MSG_STOP_REQUEST "stopRequest"
// Sent by the Wasm module when streaming has stopped, whether requested by the user or not
#define MSG_STREAM_TERMINATED "streamTerminated: "
// Requests the Wasm module to open the specified URL
#define MSG_OPENURL "openUrl"

using EmssLatencyMode = samsung::wasm::ElementaryMediaStreamSource::LatencyMode;
using EmssRenderingMode = samsung::wasm::ElementaryMediaStreamSource::RenderingMode;

MoonlightInstance* g_Instance;

MoonlightInstance::MoonlightInstance()
  : m_AudioBackend(AudioBackend::Emss),
    m_AudioJitterMs(0),
    m_OpusDecoder(NULL),
    m_MouseLocked(false),
    m_MouseLastPosX(-1),
    m_MouseLastPosY(-1),
    m_WaitingForAllModifiersUp(false),
    m_AccumulatedTicks(0),
    m_MouseDeltaX(0),
    m_MouseDeltaY(0),
    m_HttpThreadPoolSequence(0),
    m_Dispatcher("Curl"),
    m_Mutex(),
    m_EmssStateChanged(),
    m_EmssAudioStateChanged(),
    m_EmssVideoStateChanged(),
    m_EmssReadyState(EmssReadyState::kDetached),
    m_AudioStarted(false),
    m_VideoStarted(false),
    m_AudioSessionId(0),
    m_VideoSessionId(0),
    m_MediaElement("wasm_module"),
    m_Source(nullptr),
    m_SourceListener(this),
    m_AudioTrackListener(this),
    m_VideoTrackListener(this),
    m_AudioTrack(),
    m_VideoTrack(),
    m_ConnectionCancelled(false),
    m_StopThread(0),
    m_SourceClosed(false),
    m_SourceAttached(false) {
      m_Dispatcher.start();
    }

MoonlightInstance::~MoonlightInstance() { 
  m_Dispatcher.stop();
}

void MoonlightInstance::OnConnectionStarted(uint32_t unused) {
  // Tell the front end
  PostToJs(std::string("Connection Established"));
}

void MoonlightInstance::OnConnectionStopped(uint32_t error) {
  // Not running anymore
  m_Running = false;

  // Unlock the mouse
  UnlockMouse();

  // Spawn teardown thread to cleanup EMSS pipeline
  pthread_create(&m_StopThread, NULL, MoonlightInstance::StopThreadFunc, NULL);

  // Notify the JS code that the stream has ended
  PostToJs(std::string(MSG_STREAM_TERMINATED + std::to_string((int)error)));
}

void MoonlightInstance::StopConnection() {
  CancelPendingSetup();

  // We'll need to call the listener ourselves since our connection terminated
  // callback won't be invoked for a manually requested termination.
  OnConnectionStopped(0);
}

void MoonlightInstance::CancelPendingSetup() {
  // Mark the connection as cancelled and wake up the media pipeline setup if it's waiting,
  // so that the connection thread can return from LiStartConnection. The flag is set while
  // holding the mutex, so that a wait that is just about to start can't miss the wake-up.
  std::unique_lock<std::mutex> lock(m_Mutex);
  m_ConnectionCancelled = true;
  m_EmssStateChanged.notify_all();
  m_EmssAudioStateChanged.notify_all();
  m_EmssVideoStateChanged.notify_all();
}

void* MoonlightInstance::StopThreadFunc(void* context) {
  // We must join the connection thread first, because LiStopConnection must
  // not be invoked during LiStartConnection.
  pthread_join(g_Instance->m_ConnectionThread, NULL);

  // Force raise all modifier keys to avoid leaving them down after disconnecting
  LiSendKeyboardEvent(0xA0, KEY_ACTION_UP, 0);
  LiSendKeyboardEvent(0xA1, KEY_ACTION_UP, 0);
  LiSendKeyboardEvent(0xA2, KEY_ACTION_UP, 0);
  LiSendKeyboardEvent(0xA3, KEY_ACTION_UP, 0);
  LiSendKeyboardEvent(0xA4, KEY_ACTION_UP, 0);
  LiSendKeyboardEvent(0xA5, KEY_ACTION_UP, 0);

  // Not running anymore
  g_Instance->m_Running = false;

  // We also need to stop this thread after the connection thread, because it
  // depends on being initialized there. It's only started once the connection
  // is established, so there's nothing to join if the connection failed to start.
  if (g_Instance->m_InputThread != 0) {
    pthread_join(g_Instance->m_InputThread, NULL);
    g_Instance->m_InputThread = 0;
  }

  // Stop the connection
  LiStopConnection();

  // Close the media source to prepare for the next stream
  g_Instance->CloseMediaSource();

  return NULL;
}

void MoonlightInstance::CloseMediaSource() {
  if (!m_Source) {
    return;
  }

  {
    std::unique_lock<std::mutex> lock(m_Mutex);
    m_SourceClosed = false;
  }

  // Close the media source and release tracks to ensure WebKit garbage collection
  m_Source->Close([](samsung::wasm::OperationResult err) {
    g_Instance->m_AudioTrack = samsung::wasm::ElementaryMediaTrack();
    g_Instance->m_VideoTrack = samsung::wasm::ElementaryMediaTrack();

    std::unique_lock<std::mutex> lock(g_Instance->m_Mutex);
    g_Instance->m_SourceClosed = true;
    g_Instance->m_SourceClosedCV.notify_all();
  });

  // Synchronously wait for the source to close before returning, which prevents the
  // next StartStream from stomping on our teardown. The wait is bounded, because the
  // next StartStream waits for the teardown on the main thread, which would freeze
  // the whole application if the source never reported that it closed.
  std::unique_lock<std::mutex> lock(m_Mutex);
  if (!m_SourceClosedCV.wait_for(lock, std::chrono::seconds(5), [this] {
    return m_SourceClosed.load();
  })) {
    ClLogMessage("Timed out waiting for the media source to close\n");
  }

  // Reset EMSS state variables for the next stream
  m_EmssReadyState = EmssReadyState::kDetached;
  m_AudioStarted = false;
  m_VideoStarted = false;
  m_AudioSessionId = 0;
  m_VideoSessionId = 0;
  m_SourceAttached = false;
}

void* MoonlightInstance::InputThreadFunc(void* context) {
  MoonlightInstance* me = (MoonlightInstance*)context;

  while (me->m_Running) {
    // Poll gamepad input
    me->PollGamepads();
    // Report mouse movement
    me->ReportMouseMovement();
    // Poll every 5 ms
    usleep(5 * 1000);
  }

  return NULL;
}

void* MoonlightInstance::ConnectionThreadFunc(void* context) {
  MoonlightInstance* me = (MoonlightInstance*)context;
  int err;
  SERVER_INFORMATION serverInfo;

  // Post a status update before we begin
  PostToJs(std::string("Starting connection to: ") + me->m_Host);

  // Populate the server information
  LiInitializeServerInformation(&serverInfo);
  serverInfo.address = me->m_Host.c_str();
  serverInfo.serverInfoAppVersion = me->m_AppVersion.c_str();
  serverInfo.serverInfoGfeVersion = me->m_GfeVersion.c_str();
  serverInfo.rtspSessionUrl = me->m_RtspUrl.c_str();

  // Initialize the server codec mode support with default value
  serverInfo.serverCodecModeSupport = 0;
  // Handle setting of server codec mode support values ​​based on the selected video format
  if (me->m_StreamConfig.supportedVideoFormats & VIDEO_FORMAT_H264) { // H.264
    // Apply the appropriate value for the H.264 server codec
    serverInfo.serverCodecModeSupport |= SCM_H264;
    PostToJs("Selecting the server code mode to: SCM_H264");
  }
  if (me->m_StreamConfig.supportedVideoFormats & VIDEO_FORMAT_H265) { // HEVC
    // Apply the appropriate value for the HEVC server codec
    serverInfo.serverCodecModeSupport |= SCM_HEVC;
    PostToJs("Selecting the server code mode to: SCM_HEVC");
  }
  if (me->m_StreamConfig.supportedVideoFormats & VIDEO_FORMAT_H265_MAIN10) { // HEVC Main10
    // Apply the appropriate value for the HEVC Main10 server codec
    serverInfo.serverCodecModeSupport |= SCM_HEVC_MAIN10;
    PostToJs("Selecting the server code mode to: SCM_HEVC_MAIN10");
  }
  if (me->m_StreamConfig.supportedVideoFormats & VIDEO_FORMAT_AV1_MAIN8) { // AV1
    // Apply the appropriate value for the AV1 server codec
    serverInfo.serverCodecModeSupport |= SCM_AV1_MAIN8;
    PostToJs("Selecting the server code mode to: SCM_AV1_MAIN8");
  }
  if (me->m_StreamConfig.supportedVideoFormats & VIDEO_FORMAT_AV1_MAIN10) { // AV1 Main10
    // Apply the appropriate value for the AV1 Main10 server codec
    serverInfo.serverCodecModeSupport |= SCM_AV1_MAIN10;
    PostToJs("Selecting the server code mode to: SCM_AV1_MAIN10");
  }
  // Handle fall back logic for server codec mode support
  if (serverInfo.serverCodecModeSupport == 0) { // Unset
    // Fallback to H.264 if no server codec was selected
    serverInfo.serverCodecModeSupport = SCM_H264;
    PostToJs("Selecting the fallback server code mode to: SCM_H264");
  }

  // Initialize the audio renderer capabilities with the value shared by both audio backends
  MoonlightInstance::s_ArCallbacks.capabilities = CAPABILITY_DIRECT_SUBMIT;
  // Handle setting of the audio renderer capabilities based on the selected audio backend
  if (me->m_AudioBackend == AudioBackend::WebAudio) { // Web Audio
    // The Web Audio backend reads the samples per frame from the Opus configuration, so it can
    // render the longer frames that the RTSP negotiation may choose on low bitrate streams
    MoonlightInstance::s_ArCallbacks.capabilities |= CAPABILITY_SUPPORTS_ARBITRARY_AUDIO_DURATION;
    PostToJs("Selecting the audio renderer capabilities to: CAPABILITY_DIRECT_SUBMIT | CAPABILITY_SUPPORTS_ARBITRARY_AUDIO_DURATION");
  } else { // EMSS, or disabled audio output
    // The EMSS backend expects the fixed 5 ms frames that are negotiated without that capability,
    // and the frame duration doesn't matter when the audio output is disabled
    PostToJs("Selecting the audio renderer capabilities to: CAPABILITY_DIRECT_SUBMIT");
  }

  err = LiStartConnection(&serverInfo, &me->m_StreamConfig, &MoonlightInstance::s_ClCallbacks,
    &MoonlightInstance::s_DrCallbacks, &MoonlightInstance::s_ArCallbacks, NULL, 0, NULL, 0);
  if (err != 0) {
    // If the connection failed on its own, no stop thread will be started to tear it down,
    // so close the media source here. Otherwise it stays attached and the next stream can't
    // set up its media pipeline. This is done before notifying the JS code, so that the
    // next stream can't be started while the source is still closing.
    if (!me->m_ConnectionCancelled && me->m_SourceAttached) {
      me->CloseMediaSource();
    }

    // Notify the JS code that the stream has ended!
    // NB: We pass error code 0 here to avoid triggering a "Connection terminated" warning message.
    if (me->m_ConnectionCancelled) {
      PostToJs(MSG_STREAM_TERMINATED + std::to_string(0));
    } else {
      PostToJs(MSG_STREAM_TERMINATED + std::to_string(err));
    }
    return NULL;
  }

  // Set running state before starting connection-specific threads
  me->m_Running = true;

  pthread_create(&me->m_InputThread, NULL, MoonlightInstance::InputThreadFunc, me);

  return NULL;
}

static void HexStringToBytes(const char* str, char* output) {
  for (size_t i = 0; i < strlen(str); i += 2) {
    sscanf(&str[i], "%2hhx", &output[i / 2]);
  }
}

MessageResult MoonlightInstance::StartStream(std::string host, int httpPort, std::string width, std::string height, std::string fps, std::string bitrate,
  std::string rikey, std::string rikeyid, std::string appversion, std::string gfeversion, std::string rtspurl, int serverCodecModeSupport,
  bool framePacing, bool optimizeGames, bool swapMouseButtons, bool rumbleFeedback, bool mouseEmulation, bool flipABfaceButtons,
  bool flipXYfaceButtons, std::string audioBackend, std::string audioConfig, bool audioSync, int audioJitterMs, bool playHostAudio,
  bool decryptHostAudio, std::string videoCodec, bool hdrMode, bool fullRange, bool gameMode, bool disableWarnings, bool performanceStats) {

  // Stop any existing connection and wait for it to finish
  if (m_StopThread != 0) {
    pthread_join(m_StopThread, NULL);
    m_StopThread = 0;
  }

  // Initialize the connection state variables for the new stream
  m_ConnectionCancelled = false;
  m_SourceClosed = false;
  m_SourceAttached = false;
  m_InputThread = 0;

  // Log the parameters from the start message
  PostToJs("Setting the Host Address to: " + host + ":" + std::to_string(httpPort));
  PostToJs("Setting the Video Resolution to: " + width + "x" + height);
  PostToJs("Setting the Video Frame Rate to: " + fps + " FPS");
  PostToJs("Setting the Video Bitrate to: " + bitrate + " Kbps");
  PostToJs("Setting the Remote Input Key to: " + rikey + " with ID: " + rikeyid);
  PostToJs("Setting the App Version to: " + appversion);
  PostToJs("Setting the GFE Version to: " + gfeversion);
  PostToJs("Setting the RTSP Session URL to: " + rtspurl);
  PostToJs("Setting the Server Codec Mode Support to: " + std::to_string(serverCodecModeSupport));
  PostToJs("Setting the Video Frame Pacing to: " + std::to_string(framePacing));
  PostToJs("Setting the Optimize Game Settings to: " + std::to_string(optimizeGames));
  PostToJs("Setting the Swap Mouse Buttons to: " + std::to_string(swapMouseButtons));
  PostToJs("Setting the Rumble Feedback to: " + std::to_string(rumbleFeedback));
  PostToJs("Setting the Mouse Emulation to: " + std::to_string(mouseEmulation));
  PostToJs("Setting the Flip A/B Face Buttons to: " + std::to_string(flipABfaceButtons));
  PostToJs("Setting the Flip X/Y Face Buttons to: " + std::to_string(flipXYfaceButtons));
  PostToJs("Setting the Audio Backend to: " + audioBackend);
  PostToJs("Setting the Audio Configuration to: " + audioConfig);
  PostToJs("Setting the Audio Synchronization to: " + std::to_string(audioSync));
  PostToJs("Setting the Audio Jitter Buffer to: " + std::to_string(audioJitterMs) + " ms");
  PostToJs("Setting the Play Host Audio to: " + std::to_string(playHostAudio));
  PostToJs("Setting the Decrypt Host Audio to: " + std::to_string(decryptHostAudio));
  PostToJs("Setting the Video Codec to: " + videoCodec);
  PostToJs("Setting the Video HDR to: " + std::to_string(hdrMode));
  PostToJs("Setting the Full Color Range to: " + std::to_string(fullRange));
  PostToJs("Setting the Game Mode to: " + std::to_string(gameMode));
  PostToJs("Setting the Disable Connection Warnings to: " + std::to_string(disableWarnings));
  PostToJs("Setting the Performance Statistics to: " + std::to_string(performanceStats));

  // Populate the stream configuration
  LiInitializeStreamConfiguration(&m_StreamConfig);
  m_StreamConfig.width = stoi(width);
  m_StreamConfig.height = stoi(height);
  m_StreamConfig.fps = stoi(fps);
  m_StreamConfig.bitrate = stoi(bitrate); // kilobits per second
  m_StreamConfig.packetSize = 1392;
  m_StreamConfig.streamingRemotely = STREAM_CFG_AUTO;

  // Initialize the audio backend with default value
  m_AudioBackend = AudioBackend::Emss;
  // Handle setting of the audio backend based on the selected backend
  if (audioBackend == "EMSS") { // Elementary Media Stream Source
    // Apply the appropriate value for the EMSS backend
    m_AudioBackend = AudioBackend::Emss;
    PostToJs("Selecting the audio backend to: AUDIO_BACKEND_EMSS");
  } else if (audioBackend == "WebAudio") { // Web Audio
    // Apply the appropriate value for the Web Audio backend
    m_AudioBackend = AudioBackend::WebAudio;
    PostToJs("Selecting the audio backend to: AUDIO_BACKEND_WEB_AUDIO");
  } else if (audioBackend == "Disabled") { // No audio output
    // Apply the appropriate value when the audio output is disabled
    m_AudioBackend = AudioBackend::Disabled;
    PostToJs("Selecting the audio backend to: AUDIO_BACKEND_DISABLED");
  } else { // Unknown
    // Default case for unsupported audio backend selection
    ClLogMessage("Unsupported audio backend '%s' detected! Reverting to the default backend...\n", audioBackend.c_str());
    PostToJs("Selecting the fallback audio backend to: AUDIO_BACKEND_EMSS");
  }

  // Initialize the audio configuration with default value
  m_StreamConfig.audioConfiguration = 0;
  // Handle setting of audio configuration values ​​based on the selected audio
  if (audioConfig == "Stereo") { // Stereo
    // Apply the appropriate value for the Stereo audio
    m_StreamConfig.audioConfiguration |= AUDIO_CONFIGURATION_STEREO;
    PostToJs("Selecting the audio config to: AUDIO_CONFIGURATION_STEREO");
  } else if (audioConfig == "51Surround") { // 5.1 Surround
    // Apply the appropriate value for the 5.1 Surround audio
    m_StreamConfig.audioConfiguration |= AUDIO_CONFIGURATION_51_SURROUND;
    PostToJs("Selecting the audio config to: AUDIO_CONFIGURATION_51_SURROUND");
  } else if (audioConfig == "71Surround") { // 7.1 Surround
    // Apply the appropriate value for the 7.1 Surround audio
    m_StreamConfig.audioConfiguration |= AUDIO_CONFIGURATION_71_SURROUND;
    PostToJs("Selecting the audio config to: AUDIO_CONFIGURATION_71_SURROUND");
  } else { // Unknown
    // Default case for unsupported audio selection
    ClLogMessage("Unsupported audio config '%s' detected! Reverting to the default audio...\n", audioConfig.c_str());
  }
  // Handle fall back logic for audio configuration
  if (m_StreamConfig.audioConfiguration == 0) { // Unset
    // Fallback to Stereo if no audio was selected
    m_StreamConfig.audioConfiguration = AUDIO_CONFIGURATION_STEREO;
    PostToJs("Selecting the fallback audio config to: AUDIO_CONFIGURATION_STEREO");
  }
  // Store the audio configuration value from the stream configurations
  m_AudioConfig = m_StreamConfig.audioConfiguration;

  // Initialize the supported video format with default value
  m_StreamConfig.supportedVideoFormats = 0;
  // Handle setting of supported video format values ​​based on the selected codec
  if (videoCodec == "H264") { // H.264
    // Apply the appropriate value for the H.264 codec
    m_StreamConfig.supportedVideoFormats |= VIDEO_FORMAT_H264;
    PostToJs("Selecting the video format to: VIDEO_FORMAT_H264");
  } else if (videoCodec == "HEVC") { // HEVC
    // Apply the desired HDR or SDR profile ​for the HEVC codec based on the HDR toggle switch state
    m_StreamConfig.supportedVideoFormats |= hdrMode ? VIDEO_FORMAT_H265_MAIN10 : VIDEO_FORMAT_H265;
    PostToJs(hdrMode ? "Selecting the video format to: VIDEO_FORMAT_H265_MAIN10" : "Selecting the video format to: VIDEO_FORMAT_H265");
  } else if (videoCodec == "AV1") { // AV1
    // Apply the desired HDR or SDR profile ​for the AV1 codec based on the HDR toggle switch state
    m_StreamConfig.supportedVideoFormats |= hdrMode ? VIDEO_FORMAT_AV1_MAIN10 : VIDEO_FORMAT_AV1_MAIN8;
    PostToJs(hdrMode ? "Selecting the video format to: VIDEO_FORMAT_AV1_MAIN10" : "Selecting the video format to: VIDEO_FORMAT_AV1_MAIN8");
  } else { // Unknown
    // Default case for unsupported codec selection
    ClLogMessage("Unsupported video codec '%s' detected! Reverting to the default codec...\n", videoCodec.c_str());
  }
  // Handle fall back logic for supported video formats
  if (m_StreamConfig.supportedVideoFormats == 0) { // Unset
    // Fallback to H.264 if no codec was selected
    m_StreamConfig.supportedVideoFormats = VIDEO_FORMAT_H264;
    PostToJs("Selecting the fallback video format to: VIDEO_FORMAT_H264");
  }

  // Initialize the color space with default value
  m_StreamConfig.colorSpace = 0;
  // Apply the desired color space ​based on the HDR toggle switch state.
  // Uses Rec. 709 for standard HD video to prevent unwanted color shifts 
  // caused by the SD-intended Rec. 601, and Rec. 2020 for HDR streams.
  m_StreamConfig.colorSpace |= hdrMode ? COLORSPACE_REC_2020 : COLORSPACE_REC_709;

  // Initialize the color range with default value
  m_StreamConfig.colorRange = 0;
  // Apply the desired color range ​based on the toggle switch state
  m_StreamConfig.colorRange |= fullRange ? COLOR_RANGE_FULL : COLOR_RANGE_LIMITED;

  // Apply encryption audio only when decrypt host audio is enabled, otherwise disable encryption
  m_StreamConfig.encryptionFlags = decryptHostAudio ? ENCFLG_AUDIO : ENCFLG_NONE;

  // Load the rikey and rikeyid into the stream configuration
  HexStringToBytes(rikey.c_str(), m_StreamConfig.remoteInputAesKey);
  int rikeyiv = htonl(stoi(rikeyid));
  memcpy(m_StreamConfig.remoteInputAesIv, &rikeyiv, sizeof(rikeyiv));

  // Apply the desired input and gamepad settings ​based on the toggle switch states
  HandleInputSettings(swapMouseButtons);
  HandleGamepadInputState(rumbleFeedback, mouseEmulation, flipABfaceButtons, flipXYfaceButtons);

  // Apply the desired latency mode ​based on the toggle switch state
  EmssLatencyMode selectedLatencyMode = gameMode ? EmssLatencyMode::kUltraLow : EmssLatencyMode::kLow;
  PostToJs(gameMode ? "Selecting the latency mode to: LATENCY_MODE_ULTRA_LOW" : "Selecting the latency mode to: LATENCY_MODE_LOW");
  // Create the media source with the selected latency and rendering modes
  m_Source = std::make_unique<samsung::wasm::ElementaryMediaStreamSource>(
    selectedLatencyMode,
    EmssRenderingMode::kMediaElement
  );
  // Set the source listener to the media source
  m_Source->SetListener(&m_SourceListener);

  // Store the parameters from the start message
  m_Host = host;
  m_HttpPort = httpPort;
  m_Width = width;
  m_Height = height;
  m_Framerate = fps;
  m_Bitrate = bitrate;
  m_AppVersion = appversion;
  m_GfeVersion = gfeversion;
  m_RtspUrl = rtspurl;
  m_ServerCodecModeSupport = serverCodecModeSupport;
  m_FramePacingEnabled = framePacing;
  m_OptimizeGamesEnabled = optimizeGames;
  m_SwapMouseButtonsEnabled = swapMouseButtons;
  m_RumbleFeedbackEnabled = rumbleFeedback;
  m_MouseEmulationEnabled = mouseEmulation;
  m_FlipABfaceButtonsEnabled = flipABfaceButtons;
  m_FlipXYfaceButtonsEnabled = flipXYfaceButtons;
  m_AudioSyncEnabled = audioSync;
  m_AudioJitterMs = audioJitterMs;
  m_PlayHostAudioEnabled = playHostAudio;
  m_DecryptHostAudioEnabled = decryptHostAudio;
  m_HdrModeEnabled = hdrMode;
  m_FullRangeEnabled = fullRange;
  m_GameModeEnabled = gameMode;
  m_DisableWarningsEnabled = disableWarnings;
  m_PerformanceStatsEnabled = performanceStats;

  // Initialize the rendering surface before starting the connection
  if (InitializeRenderingSurface(m_StreamConfig.width, m_StreamConfig.height)) {
    // Start the worker thread to establish the connection
    pthread_create(&m_ConnectionThread, NULL, MoonlightInstance::ConnectionThreadFunc, this);
  } else {
    // Failed to initialize renderer
    OnConnectionStopped(0);
  }

  return MessageResult::Resolve();
}

MessageResult MoonlightInstance::StopStream() {
  // Begin connection teardown
  StopConnection();

  return MessageResult::Resolve();
}

extern "C" void http_cancel_request();

MessageResult MoonlightInstance::CancelRequest() {
  ClLogMessage("%s: Canceling any ongoing HTTP request...\n", __func__);
  // Begin canceling the HTTP request
  http_cancel_request();

  return MessageResult::Resolve();
}

void MoonlightInstance::STUN_private(int callbackId) {
  unsigned int wanAddr;
  char addrStr[128] = {};

  if (LiFindExternalAddressIP4("stun.moonlight-stream.org", 3478, &wanAddr) == 0) {
    inet_ntop(AF_INET, &wanAddr, addrStr, sizeof(addrStr));
    PostPromiseMessage(callbackId, "resolve", std::string(addrStr, strlen(addrStr)));
  } else {
    PostPromiseMessage(callbackId, "resolve", "");
  }
}

void MoonlightInstance::STUN(int callbackId) {
  m_Dispatcher.post_job(std::bind(&MoonlightInstance::STUN_private, this, callbackId), false);
}

void MoonlightInstance::Pair_private(int callbackId, std::string serverMajorVersion, std::string address, int httpPort, std::string randomNumber) {
  char* ppkstr;
  int err = gs_pair(atoi(serverMajorVersion.c_str()), address.c_str(), (unsigned short)httpPort, randomNumber.c_str(), &ppkstr);

  ClLogMessage("Paired host address: %s:%d using PIN: %s with result: %d\n", address.c_str(), httpPort, randomNumber.c_str(), err);
  if (err == 0) {
    PostPromiseMessage(callbackId, "resolve", ppkstr);
    free(ppkstr);
  } else {
    PostPromiseMessage(callbackId, "reject", std::to_string(err));
  }
}

void MoonlightInstance::Pair(int callbackId, std::string serverMajorVersion, std::string address, int httpPort, std::string randomNumber) {
  ClLogMessage("%s with host address: %s:%d\n", __func__, address.c_str(), httpPort);
  m_Dispatcher.post_job(std::bind(&MoonlightInstance::Pair_private, this, callbackId, serverMajorVersion, address, httpPort, randomNumber), false);
}

void MoonlightInstance::WakeOnLan(int callbackId, std::string macAddress) {
  m_Dispatcher.post_job(std::bind(&MoonlightInstance::WakeOnLan_private, this, callbackId, macAddress), false);
}

void MoonlightInstance::WakeOnLan_private(int callbackId, std::string macAddress) {
  unsigned char magicPacket[102];
  unsigned char mac[6];

  // Parse the MAC address string into a byte array
  int macBytes = sscanf(macAddress.c_str(), "%hhx:%hhx:%hhx:%hhx:%hhx:%hhx", &mac[0], &mac[1], &mac[2], &mac[3], &mac[4], &mac[5]);
  // Check if the MAC address was parsed correctly
  if (macBytes != 6) {
    ClLogMessage("Failed to parse MAC address: %s\n", macAddress.c_str());
    PostPromiseMessage(callbackId, "reject", "Failed to parse MAC address");
    return;
  }

  // Flag to track if the MAC address is all zeros
  bool isZeroMac = true;
  // Loop through each byte of the MAC address to check if it is all zeros
  for (int i = 0; i < 6; i++) {
    // Check if the current byte of the MAC address is not zero
    if (mac[i] != 0) {
      isZeroMac = false;
      break;
    }
  }

  // If the MAC address is all zeros, return without sending the magic packet
  if (isZeroMac) {
    ClLogMessage("Invalid MAC address: default zero MAC address not allowed: %s\n", macAddress.c_str());
    PostPromiseMessage(callbackId, "reject", "Invalid MAC address: default zero MAC address not allowed");
    return;
  }

  // Construct the magic packet header: 6 bytes of 0xFF
  for (int i = 0; i < 6; i++) {
    magicPacket[i] = 0xFF;
  }

  // Append the MAC address 16 times to complete the magic packet
  for (int i = 1; i <= 16; i++) {
    memcpy(&magicPacket[i * 6], &mac, 6 * sizeof(unsigned char));
  }

  // Create UDP socket for IPv4 address
  int udp4Socket = socket(AF_INET, SOCK_DGRAM, IPPROTO_UDP);
  // Check if the UDP socket for IPv4 address was created successfully
  if (udp4Socket < 0) {
    ClLogMessage("Failed to create UDP socket for IPv4 address!");
    PostPromiseMessage(callbackId, "reject", "Failed to create UDP socket for IPv4 address!");
    return;
  }

  // Enable broadcasting on the UDP socket for IPv4 address
  int broadcast = 1;
  int sockopt = setsockopt(udp4Socket, SOL_SOCKET, SO_BROADCAST, &broadcast, sizeof(broadcast));
  // Check if broadcasting was enabled successfully
  if (sockopt < 0) {
    ClLogMessage("Failed to enable broadcast on UDP socket for IPv4 address!");
    close(udp4Socket);
    PostPromiseMessage(callbackId, "reject", "Failed to enable broadcast on UDP socket for IPv4 address!");
    return;
  }

  // Initialize the socket structure for IPv4 address
  struct sockaddr_in addr4;
  memset(&addr4, 0, sizeof(addr4));
  addr4.sin_family = AF_INET; // IPv4 family
  addr4.sin_port = htons(9); // Wake-on-LAN typically uses standard port 9
  addr4.sin_addr.s_addr = INADDR_BROADCAST; // Broadcast address

  // Flag to track if the magic packet was sent successfully over either IPv4 or IPv6 address
  bool sentWol = false;

  // Send the magic packet over IPv4 address
  int sentPacket4 = sendto(udp4Socket, magicPacket, sizeof(magicPacket), 0, (struct sockaddr*) &addr4, sizeof(addr4));

  // Close the UDP socket for IPv4 address after sending the magic packet
  close(udp4Socket);

  // Check if the magic packet was able to be sent successfully over IPv4 address
  if (sentPacket4 > 0) {
    ClLogMessage("Magic packet sent successfully over IPv4 to MAC address: %s\n", macAddress.c_str());
    sentWol = true;
  } else {
    ClLogMessage("Failed to send magic packet over IPv4 to MAC address: %s\n", macAddress.c_str());
  }

  // Send the magic packet over IPv6 address
  int udp6Socket = socket(AF_INET6, SOCK_DGRAM, IPPROTO_UDP);
  // Check if the UDP socket for IPv6 address was created successfully
  if (udp6Socket >= 0) {
    // Initialize the socket structure for IPv6 address
    struct sockaddr_in6 addr6;
    memset(&addr6, 0, sizeof(addr6));
    addr6.sin6_family = AF_INET6; // IPv6 family
    addr6.sin6_port = htons(9); // Wake-on-LAN typically uses standard port 9
    inet_pton(AF_INET6, "ff02::1", &addr6.sin6_addr); // ff02::1 is the link-local all-nodes Multicast address

    // Send the magic packet over IPv6 address
    int sentPacket6 = sendto(udp6Socket, magicPacket, sizeof(magicPacket), 0, (struct sockaddr*) &addr6, sizeof(addr6));

    // Close the UDP socket for IPv6 address after sending the magic packet
    close(udp6Socket);

    // Check if the magic packet was able to be sent successfully over IPv6 address
    if (sentPacket6 > 0) {
      ClLogMessage("Magic packet sent successfully over IPv6 to MAC address: %s\n", macAddress.c_str());
      sentWol = true;
    } else {
      ClLogMessage("Failed to send magic packet over IPv6 to MAC address: %s\n", macAddress.c_str());
    }
  }

  // If the magic packet was not sent successfully over either IPv4 or IPv6, reject the promise with an error message
  if (!sentWol) {
    PostPromiseMessage(callbackId, "reject", "Failed to send magic packet");
    return;
  }

  // If the magic packet was sent successfully, resolve the promise with a success message
  PostPromiseMessage(callbackId, "resolve", "Magic packet sent successfully to MAC address: " + macAddress);
}

bool MoonlightInstance::Init(uint32_t argc, const char* argn[], const char* argv[]) {
  g_Instance = this;
  return true;
}

int main(int argc, char** argv) {
  g_Instance = new MoonlightInstance();

  emscripten_set_mousemove_callback(kCanvasName, NULL, EM_TRUE, handleMouseMove);
  emscripten_set_mouseup_callback(kCanvasName, NULL, EM_TRUE, handleMouseUp);
  emscripten_set_mousedown_callback(kCanvasName, NULL, EM_TRUE, handleMouseDown);
  emscripten_set_wheel_callback(kCanvasName, NULL, EM_TRUE, handleWheel);
  emscripten_set_keyup_callback(kCanvasName, NULL, EM_TRUE, handleKeyUp);
  emscripten_set_keydown_callback(kCanvasName, NULL, EM_TRUE, handleKeyDown);

  // As we want to setup callbacks on DOM document and
  // emscripten_set_pointerlock... calls use document.querySelector
  // method, passing first argument to it, I've workaround for it
  // When passing address 0x1, js glue code replace it with document object
  static const char* kDocument = reinterpret_cast<const char*>(0x1);
  emscripten_set_pointerlockchange_callback(kDocument, NULL, EM_TRUE, handlePointerLockChange);
  emscripten_set_pointerlockerror_callback(kDocument, NULL, EM_TRUE, handlePointerLockError);

  EM_ASM(Module['noExitRuntime'] = true);
  unsigned char buffer[128];
  int rc = RAND_bytes(buffer, sizeof(buffer));

  if (rc != 1) {
    g_Instance->ClLogMessage("RAND_bytes failed!\n");
  }

  RAND_seed(buffer, 128);
}

MessageResult startStream(std::string host, int httpPort, std::string width, std::string height, std::string fps, std::string bitrate,
  std::string rikey, std::string rikeyid, std::string appversion, std::string gfeversion, std::string rtspurl, int serverCodecModeSupport,
  bool framePacing, bool optimizeGames, bool swapMouseButtons, bool rumbleFeedback, bool mouseEmulation, bool flipABfaceButtons,
  bool flipXYfaceButtons, std::string audioBackend, std::string audioConfig, bool audioSync, int audioJitterMs, bool playHostAudio,
  bool decryptHostAudio, std::string videoCodec, bool hdrMode, bool fullRange, bool gameMode, bool disableWarnings, bool performanceStats) {
  PostToJs("Starting the streaming session...");
  return g_Instance->StartStream(host, httpPort, width, height, fps, bitrate, rikey, rikeyid, appversion, gfeversion, rtspurl, serverCodecModeSupport,
  framePacing, optimizeGames, swapMouseButtons, rumbleFeedback, mouseEmulation, flipABfaceButtons, flipXYfaceButtons, audioBackend, audioConfig,
  audioSync, audioJitterMs, playHostAudio, decryptHostAudio, videoCodec, hdrMode, fullRange, gameMode, disableWarnings, performanceStats);
}

MessageResult stopStream() {
  PostToJs("Stopping the streaming session...");
  return g_Instance->StopStream();
}

MessageResult cancelRequest() {
  return g_Instance->CancelRequest();
}

void toggleStats() {
  g_Instance->TogglePerformanceStats();
}

void stun(int callbackId) {
  g_Instance->STUN(callbackId);
}

void pair(int callbackId, std::string serverMajorVersion, std::string address, int httpPort, std::string randomNumber, std::string uniqueId) {
  if (g_UniqueId) {
    free(g_UniqueId);
  }
  g_UniqueId = strdup(uniqueId.c_str());
  g_Instance->Pair(callbackId, serverMajorVersion, address, httpPort, randomNumber);
}

void wakeOnLan(int callbackId, std::string macAddress) {
  g_Instance->WakeOnLan(callbackId, macAddress);
}

void PostToJs(std::string msg) {
  MAIN_THREAD_EM_ASM({
    const msg = UTF8ToString($0);
    handleMessage(msg);
  }, msg.c_str());
}

void PostToJsAsync(std::string msg) {
  MAIN_THREAD_ASYNC_EM_ASM({
    const msg = UTF8ToString($0);
    handleMessage(msg);
  }, msg.c_str());
}

void PostPromiseMessage(int callbackId, const std::string& type, const std::string& response) {
  MAIN_THREAD_EM_ASM({
    const type = UTF8ToString($1);
    const response = UTF8ToString($2);
    handlePromiseMessage($0, type, response);
  }, callbackId, type.c_str(), response.c_str());
}

void PostPromiseMessage(int callbackId, const std::string& type, const std::vector<uint8_t>& response) {
  MAIN_THREAD_EM_ASM({
    const type = UTF8ToString($1);
    const response = HEAPU8.slice($2, $2 + $3);
    handlePromiseMessage($0, type, response);
  }, callbackId, type.c_str(), response.data(), response.size());
}

EMSCRIPTEN_BINDINGS(handle_message) {
  emscripten::value_object<MessageResult>("MessageResult").field("type", &MessageResult::type).field("ret", &MessageResult::ret);
  emscripten::function("startStream", &startStream);
  emscripten::function("stopStream", &stopStream);
  emscripten::function("cancelRequest", &cancelRequest);
  emscripten::function("toggleStats", &toggleStats);
  emscripten::function("stun", &stun);
  emscripten::function("pair", &pair);
  emscripten::function("wakeOnLan", &wakeOnLan);
}
