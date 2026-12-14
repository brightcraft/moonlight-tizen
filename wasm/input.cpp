#include "moonlight_wasm.hpp"

#include <Limelight.h>

#define KEY_PREFIX 0x80

// Flag for mouse to track mouse buttons state
bool swapMouseButtonsSwitch = false;

// Function to convert Emscripten mouse button to Limelight mouse button
static int ConvertButtonToLiButton(unsigned short button) {
  switch (button) {
    case 0:
      button = BUTTON_LEFT;
      break;
    case 1:
      button = BUTTON_MIDDLE;
      break;
    case 2:
      button = BUTTON_RIGHT;
      break;
    default:
      MoonlightInstance::ClLogMessage("Unhandled mouse button event: %d\n", button);
      return 0;
  }

  // Check if the swap mouse buttons switch is checked
  if (swapMouseButtonsSwitch) {
    // Swap left and right mouse buttons values
    if (button == BUTTON_LEFT) {
      button = BUTTON_RIGHT;
    } else if (button == BUTTON_RIGHT) {
      button = BUTTON_LEFT;
    }
  }

  return button;
}

// Function to get modifier flags from Emscripten keyboard event
static char GetModifierFlags(const EmscriptenKeyboardEvent &event) {
  char flags = 0;

  if (event.ctrlKey == true) {
    flags |= MODIFIER_CTRL;
  }
  if (event.altKey == true) {
    flags |= MODIFIER_ALT;
  }
  if (event.shiftKey == true) {
    flags |= MODIFIER_SHIFT;
  }

  return flags;
}

EM_BOOL MoonlightInstance::HandleMouseMove(const EmscriptenMouseEvent &event) {
  if (!m_MouseLocked) {
    return EM_FALSE;
  }

  m_MouseDeltaX += event.movementX;
  m_MouseDeltaY += event.movementY;

  m_MouseLastPosX = event.screenX;
  m_MouseLastPosY = event.screenY;

  return EM_TRUE;
}

EM_BOOL MoonlightInstance::HandleMouseUp(const EmscriptenMouseEvent &event) {
  if (!m_MouseLocked) {
    return EM_FALSE;
  }

  LiSendMouseButtonEvent(BUTTON_ACTION_RELEASE, ConvertButtonToLiButton(event.button));
  return EM_TRUE;
}

EM_BOOL MoonlightInstance::HandleMouseDown(const EmscriptenMouseEvent &event) {
  if (!m_MouseLocked) {
    LockMouse();
    m_MouseLastPosX = event.screenX;
    m_MouseLastPosY = event.screenY;
    return EM_TRUE;
  }

  LiSendMouseButtonEvent(BUTTON_ACTION_PRESS, ConvertButtonToLiButton(event.button));
  return EM_TRUE;
}

EM_BOOL MoonlightInstance::HandleWheel(const EmscriptenWheelEvent &event) {
  if (!m_MouseLocked) {
    return EM_FALSE;
  }

  // Accumulate the current tick value
  m_AccumulatedTicks -= event.deltaY;
  return EM_TRUE;
}

EM_BOOL MoonlightInstance::HandleKeyUp(const EmscriptenKeyboardEvent &event) {
  if (!m_MouseLocked) {
    return EM_FALSE;
  }

  char modifiers = GetModifierFlags(event);
  uint32_t keyCode = event.keyCode;

  // Check if all modifiers are up now
  if (m_WaitingForAllModifiersUp && modifiers == 0) {
    UnlockMouse();
    m_WaitingForAllModifiersUp = false;
  }

  LiSendKeyboardEvent(KEY_PREFIX << 8 | keyCode, KEY_ACTION_UP, modifiers);
  return EM_TRUE;
}

EM_BOOL MoonlightInstance::HandleKeyDown(const EmscriptenKeyboardEvent &event) {
  if (!m_MouseLocked) {
    return EM_FALSE;
  }

  char modifiers = GetModifierFlags(event);
  uint32_t keyCode = event.keyCode;

  // Check if the current modifier flags match the defined key combination on the keyboard
  if (modifiers == (MODIFIER_CTRL | MODIFIER_ALT | MODIFIER_SHIFT)) {
    if (keyCode == 0x51) { // Q key
      // Terminate the connection
      stopStream();
      return EM_TRUE;
    } else if (keyCode == 0x53) { // S key
      // Toggle performance stats overlay
      toggleStats();
      return EM_TRUE;
    } else {
      // Wait until these keys come up to unlock the mouse
      m_WaitingForAllModifiersUp = true;
    }
  }

  LiSendKeyboardEvent(KEY_PREFIX << 8 | keyCode, KEY_ACTION_DOWN, modifiers);
  return EM_TRUE;
}

EM_BOOL handleMouseMove(int eventType, const EmscriptenMouseEvent *event, void *userData) {
  return g_Instance->HandleMouseMove(*event);
}

EM_BOOL handleMouseUp(int eventType, const EmscriptenMouseEvent *event, void *userData) {
  return g_Instance->HandleMouseUp(*event);
}

EM_BOOL handleMouseDown(int eventType, const EmscriptenMouseEvent *event, void *userData) {
  return g_Instance->HandleMouseDown(*event);
}

EM_BOOL handleWheel(int eventType, const EmscriptenWheelEvent *event, void *userData) {
  return g_Instance->HandleWheel(*event);
}

EM_BOOL handleKeyUp(int eventType, const EmscriptenKeyboardEvent *event, void *userData) {
  return g_Instance->HandleKeyUp(*event);
}

EM_BOOL handleKeyDown(int eventType, const EmscriptenKeyboardEvent *event, void *userData) {
  return g_Instance->HandleKeyDown(*event);
}

EM_BOOL handlePointerLockChange(int eventType, const EmscriptenPointerlockChangeEvent *pointerlockChangeEvent, void *userData) {
  if (!pointerlockChangeEvent) {
    return false;
  }

  if (pointerlockChangeEvent->isActive) {
    g_Instance->DidLockMouse(0);
  } else {
    g_Instance->MouseLockLost();
  }

  return true;
}

EM_BOOL handlePointerLockError(int eventType, const void *reserved, void *userData) {
  g_Instance->DidLockMouse(eventType);
  return true;
}

// Function called during stream initialization to handle input settings changes
void MoonlightInstance::HandleInputSettings(bool swapMouseButtons) {
  // Store the new settings for use during polling
  swapMouseButtonsSwitch = swapMouseButtons;
}

// Function to report mouse movement and wheel scrolling
void MoonlightInstance::ReportMouseMovement() {
  // Handle mouse movements
  if (m_MouseDeltaX != 0 || m_MouseDeltaY != 0) {
    LiSendMouseMoveEvent(m_MouseDeltaX, m_MouseDeltaY);
    m_MouseDeltaX = m_MouseDeltaY = 0;
  }

  // Handle wheel scrolling
  if (m_AccumulatedTicks != 0) {
    // We can have fractional ticks here, so multiply by WHEEL_DELTA
    // to get actual scroll distance and use the high-res variant.
    LiSendHighResScrollEvent(m_AccumulatedTicks * 5);
    // Reset accumulated ticks
    m_AccumulatedTicks = 0;
  }
}

// Function to lock the mouse pointer to the canvas
void MoonlightInstance::LockMouse() {
  emscripten_request_pointerlock(kCanvasName, false);
}

// Function to unlock the mouse pointer from the canvas
void MoonlightInstance::UnlockMouse() {
  emscripten_exit_pointerlock();
}

// Function called when mouse lock request completes
void MoonlightInstance::DidLockMouse(int32_t result) {
  if (result != 0) {
    ClLogMessage("Error locking mouse, event type: %d\n", result);
  }

  m_MouseLocked = (result == 0);
  if (m_MouseLocked) {
    // Request an IDR frame to dump the frame queue that may have
    // built up from the GL pipeline being stalled.
    LiRequestIdrFrame();
  }
}

// Function called when mouse lock is lost
void MoonlightInstance::MouseLockLost() {
  m_MouseLocked = false;
}

// Function to send a keyboard event to the host
void sendKeyboardEvent(uint32_t keyCode, uint16_t action, char modifiers) {
  LiSendKeyboardEvent(KEY_PREFIX << 8 | keyCode, action, modifiers);
}

EMSCRIPTEN_BINDINGS(input) {
  emscripten::function("sendKeyboardEvent", &sendKeyboardEvent);
}
