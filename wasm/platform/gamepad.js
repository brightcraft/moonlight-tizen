// Define a Controller module to manage gamepad input and dispatch events when changes occur
const Controller = (function() {
  let pollingInterval = null;
  const gamepads = {};

  // Define a Button class to represent the state of a gamepad button
  class Button {
    constructor(button) {
      this.value = button.value;
      this.pressed = button.pressed;
    }
  }

  // Define a Gamepad class to represent the state of a gamepad
  class Gamepad {
    // Initialize the Gamepad instance with the current state of buttons and axes
    constructor(gamepad) {
      // Store initial button and axis states
      this.buttons = gamepad.buttons.map((button) => new Button(button));
      this.axes = gamepad.axes.slice();
    }

    // Analyze the current state of buttons and axes, and detect any changes
    analyzeButtonsAndAxes(newButtons, newAxes) {
      if (this.buttons.length !== newButtons.length || this.axes.length !== newAxes.length) {
        console.error('%c[gamepad.js, analyzeButtonsAndAxes]', 'color: red;', 'Error: New buttons or axes layout does not match the saved one!');
        return;
      }

      const changes = [];

      // Check for button state changes
      for (let i = 0; i < newButtons.length; ++i) {
        if (this.buttons[i].pressed !== newButtons[i].pressed) {
          changes.push({
            type: 'button',
            index: i,
            pressed: newButtons[i].pressed,
          });
        }
      }

      // Check for axis value changes
      for (let i = 0; i < newAxes.length; i++) {
        if (this.axes[i] !== newAxes[i]) {
          changes.push({
            type: 'axis',
            index: i,
            value: newAxes[i]
          });
        }
      }

      // If there are any changes detected, dispatch an event
      if (changes.length > 0) {
        // Dispatch a custom event with the detected changes
        window.dispatchEvent(new CustomEvent('gamepadinputchanged', {
            detail: { changes },
          })
        );
      }

      // Update stored button and axis states
      this.buttons = newButtons.map((button) => new Button(button));
      this.axes = newAxes.slice();
    }
  }

  // Handle gamepad connection event
  function gamepadConnected(gamepad) {
    // Add the connected gamepad to the registry
    gamepads[gamepad.index] = new Gamepad(gamepad);
  }

  // Handle gamepad disconnection event
  function gamepadDisconnected(gamepad) {
    // Remove the disconnected gamepad from the registry
    delete gamepads[gamepad.index];
  }

  // Analyze the state of a connected gamepad
  function analyzeGamepad(gamepad) {
    const index = gamepad.index;
    const pGamepad = gamepads[index];

    // If the gamepad is registered, analyze its buttons and axes
    if (pGamepad) {
      pGamepad.analyzeButtonsAndAxes(gamepad.buttons, gamepad.axes);
    }
  }

  // Poll the state of connected gamepads at regular intervals
  function pollGamepads() {
    // Retrieve the list of connected gamepads
    const gamepads = navigator.getGamepads ? navigator.getGamepads() : (navigator.webkitGetGamepads ? navigator.webkitGetGamepads() : []);
    // Remember input before stream launch and clear evidence for vacant slots
    for (let i = 0; i < 16; i++) {
      observeGamepad(gamepads[i], i);
    }
    // Analyze each connected gamepad
    for (const gamepad of gamepads) {
      // Check if the gamepad is valid
      if (gamepad) {
        // Analyze only valid gamepads
        analyzeGamepad(gamepad);
      }
    }
  }

  // Begin watching for gamepad events and start polling
  function startWatching() {
    // Start polling only if not already started
    if (!pollingInterval) {
      console.log('%c[gamepad.js, startWatching]', 'color: green;', 'Starting gamepad UI polling...');
      // Listen for gamepad connection and disconnection events
      window.addEventListener('gamepadconnected', function(e) {
        gamepadConnected(e.gamepad);
      });
      window.addEventListener('gamepaddisconnected', function(e) {
        gamepadDisconnected(e.gamepad);
      });
      // Start polling at regular intervals (every 5 ms)
      pollingInterval = setInterval(pollGamepads, 5);
    }
  }

  // End watching for gamepad events and stop polling
  function stopWatching() {
    // Stop polling if it is currently active
    if (pollingInterval) {
      console.log('%c[gamepad.js, stopWatching]', 'color: green;', 'Stopping gamepad UI polling...');
      clearInterval(pollingInterval);
      pollingInterval = null;
    }
  }

  return {
    startWatching,
    stopWatching 
  };
})();
