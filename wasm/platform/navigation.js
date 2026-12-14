const hoveredClassName = 'hovered';

// Check if the provided object is an HTML element
function isHtmlElement(el) {
  return (typeof HTMLElement !== 'undefined') && el instanceof HTMLElement;
}

// Resolve various target types to an actual HTML element
function resolveElement(target) {
  // If no target is provided, return null
  if (!target) {
    console.warn('%c[navigation.js, resolveElement]', 'color: orange;', 'No target element is provided!', target);
    return null;
  }
  // If the target is already an HTML element, return it directly
  if (isHtmlElement(target)) {
    return target;
  }
  // If the target is a string, treat it as an element ID
  if (typeof target === 'string') {
    return document.getElementById(target);
  }
  // If the target is an array-like object, return the first element
  if (target && target[0] && target[0].nodeType === 1) {
    return target[0];
  }
  // If the target is a DOM node, return it directly
  if (target && target.nodeType === 1) {
    return target;
  }
  // If the target is a wrapper object exposing an 'element' property, return that
  if (target && target.element && isHtmlElement(target.element)) {
    return target.element;
  }
  // If the target is a wrapper object exposing an 'el' property, return that
  if (target && target.el && isHtmlElement(target.el)) {
    return target.el;
  }
  // If the target is a string containing an element ID, retrieve the element by that ID
  if (target && typeof target.id === 'string') {
    return document.getElementById(target.id);
  }
  // If the target cannot be resolved to an element, return null
  console.warn('%c[navigation.js, resolveElement]', 'color: orange;', 'Target element cannot be resolved:', target);
  return null;
}

// Click the target element from the resolved element
function clickElement(target) {
  const element = resolveElement(target);
  // Check if the element exists before clicking
  if (!element) {
    console.warn('%c[navigation.js, clickElement]', 'color: orange;', 'Cannot click the unresolved target:', target);
    return;
  }
  // Prevent clicking if the element is disabled based on common disabled states
  if (element.disabled || element.getAttribute('aria-disabled') === 'true' || element.classList.contains('is-disabled')) {
    console.warn('%c[navigation.js, clickElement]', 'color: orange;', 'Cannot click the disabled target element:', element);
    // Check if the disabled element is the Video HDR switch
    if (element.id === 'hdrModeBtn' && !isHdrCapable) {
      // Show a warning message when attempting to enable Video HDR on incompatible TVs
      setTimeout(() => {
        warningDialog(t('Unsupported Feature'),
          t('Video HDR is not compatible on this TV model due to lack of hardware support and display capabilities.<br><br>') + 
          t('Enabling this option will not activate HDR and may result in degraded quality, washed-out video, overly dark or bright images, severe color distortion, and other visual issues.')
        );
      }, 250);
    }
    // Check if the disabled element is the Game Mode switch
    if (element.id === 'gameModeBtn') {
      // Check if the ForceGM variant is being used
      if (checkForceGMVariant()) {
        // Show a warning message when attempting to enable Game Mode on ForceGM variant
        snackbarLogLong('Warning: Game Mode setting is not compatible with Game Mode metadata in the ForceGM variant! To adjust this setting, switch to the standard variant.');
      }
      // Check if the Tizen platform is 5.5
      if (parseFloat(platformVer) === 5.5) {
        // Show a warning message when attempting to enable Game Mode on Tizen 5.5 platform
        setTimeout(() => {
          warningDialog(t('Unsupported Feature'),
            t('Game Mode (Ultra Low Latency) is not supported on Tizen %1$s due to platform limitations and lack of support from the WASM player.', platformVer) + 
            t('Attempting to enable this option will have no effect, as the decoder will force a fallback to standard Low Latency mode to maintain streaming stability.<br><br>') + 
            t('Since the Game Mode cannot be enabled, you may experience slightly higher latency while streaming. To further reduce latency, it is highly recommended to open your TV\'s Picture Settings menu and disable post-processing features such as <b>Picture Clarity</b>, <b>Contrast Enhancer</b>, and other video enhancements.')
          );
        }, 250);
      }
    }
    return;
  }
  // If inside an MDL menu, use the menu item itself for proper behavior
  const menuItem = element.closest ? element.closest('.mdl-menu__item') : null;
  // If a clickable menu item is found, use it instead of the container
  if (menuItem && typeof menuItem.click === 'function') {
    menuItem.click();
    return;
  }
  // Search for common toggle switch child elements within the target element
  const toggleSwitch = element.querySelector('input[type="checkbox"], .mdl-switch__input, [role="switch"], [aria-pressed]');
  // If a clickable child element is found, use it to trigger animations
  if (toggleSwitch && typeof toggleSwitch.click === 'function') {
    // Dispatching events for MDL ripple animations
    const eventOptions = { view: window, bubbles: true, cancelable: true };
    toggleSwitch.dispatchEvent(new MouseEvent('mousedown', eventOptions));
    toggleSwitch.dispatchEvent(new MouseEvent('mouseup', eventOptions));
    setTimeout(() => focusElement(toggleSwitch), 250);
  }
  // Click the resolved element itself if it supports click event
  if (typeof element.click === 'function') {
    element.click();
  }
}

// Mark an element based on various target types
function mark(target) {
  const element = resolveElement(target);
  // Check if the element exists before marking
  if (element) {
    // Add the hovered class and dispatch the event
    element.classList.add(hoveredClassName);
    element.dispatchEvent(new Event('mouseenter'));
  } else {
    console.warn('%c[navigation.js, mark]', 'color: orange;', 'Cannot mark the unresolved target:', target);
  }
}

// Unmark an element based on various target types
function unmark(target) {
  const element = resolveElement(target);
  // Check if the element exists before un-marking
  if (element) {
    // Remove the hovered class and dispatch the event
    element.classList.remove(hoveredClassName);
    element.dispatchEvent(new Event('mouseleave'));
  } else {
    console.warn('%c[navigation.js, unmark]', 'color: orange;', 'Cannot unmark the unresolved target:', target);
  }
}

// Get the current ID of a target element
function elementId(target) {
  const element = resolveElement(target);
  // Check if the element exists and has an ID
  if (element && element.id) {
    return element.id;
  }
  // If the target is a string, return it directly
  return typeof target === 'string' ? target : '';
}

// Safely add focus to an element
function focusElement(target) {
  const element = resolveElement(target);
  const listener = document.getElementById('listener');
  // Remove focus from the currently focused element first
  blurElement(document.activeElement);
  // Check if the element exists before adding focus
  if (!element) {
    console.warn('%c[navigation.js, focusElement]', 'color: orange;', 'Cannot focus the unresolved target:', target);
    return;
  }
  // Check if the element is a SELECT dropdown
  if (element.tagName === 'SELECT') {
    // Delegate focus to the hidden listener element
    if (listener && typeof listener.focus === 'function') {
      listener.focus();
    }
    return;
  }
  // If the element supports focus, add focus to it
  if (typeof element.focus === 'function') {
    element.focus();
  }
}

// Safely remove focus from an element
function blurElement(target) {
  const element = resolveElement(target);
  // Check if the element exists before removing focus
  if (!element) {
    console.warn('%c[navigation.js, blurElement]', 'color: orange;', 'Cannot blur the unresolved target:', target);
    return;
  }
  // If the element supports blur, remove focus from it
  if (typeof element.blur === 'function') {
    element.blur();
  }
}

// Determine if a popup menu container is active
function isPopupMenuActive(id) {
  const element = resolveElement(id);
  const parent = element ? element.parentNode : null;
  const container = parent && parent.querySelector ? parent.querySelector('.mdl-menu__container') : null;
  // Check if the container exists and is visible
  return !!(container && container.classList.contains('is-visible'));
}

// Close any active visible menu containers
function closeActiveVisibleMenu() {
  const visibleMenuContainer = document.querySelectorAll('.mdl-menu__container.is-visible');
  // If no visible menus are found, return false
  if (!visibleMenuContainer || visibleMenuContainer.length === 0) {
    return false;
  }
  // Hide each visible menu using its MaterialMenu instance
  visibleMenuContainer.forEach((menu) => {
    const visibleMenu = menu.querySelector('.mdl-menu');
    // Ensure the menu and its MaterialMenu instance exist before hiding
    if (visibleMenu && visibleMenu.MaterialMenu && typeof visibleMenu.MaterialMenu.hide === 'function') {
      visibleMenu.MaterialMenu.hide();
    }
  });
  // Simulate an Escape key press to close menus that rely on it
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', keyCode: 27, which: 27, bubbles: true }));
  // Trigger a click on the body to ensure menus are closed
  if (document.body) {
    document.body.click();
  }
  Navigation.pop();
  return true;
}

// Close a specific popup menu container by its ID
function closePopupMenu(id) {
  // If the specified menu is active, click its opener to close it
  if (isPopupMenuActive(id)) {
    // Close the popup menu by clicking its opener element
    clickElement(id);
    return true;
  }
  return closeActiveVisibleMenu();
}

// Handle the state of the host address text input field
function handleHostTextFieldState(enabled) {
  const listener = document.getElementById('listener');
  const textInput = document.getElementById('hostAddressTextInput');
  // Check if the element exists before modifying
  if (!textInput) {
    console.warn('%c[navigation.js, handleHostTextFieldState]', 'color: orange;', 'Cannot find the host address text input element!', textInput);
    return;
  }
  textInput.readOnly = !enabled;
  // Set or remove focus based on the enabled state
  if (enabled) {
    textInput.focus();
    // Trigger a click to open the virtual keyboard on Tizen devices
    if (typeof textInput.click === 'function') {
      textInput.click();
    }
  } else {
    textInput.blur();
    // In case of blur, set focus back to the hidden listener element
    if (typeof listener.focus === 'function') {
      listener.focus();
    }
  }
}

// Change the value of the host address numeric field
function adjustHostNumericFieldValue(adjust) {
  const currentItem = elementId(this.view.current());
  if (currentItem.startsWith('hostAddressField')) {
    const digitElement = document.getElementById(currentItem);
    let currentValue = parseInt(digitElement.value, 10);
    currentValue = (currentValue + adjust + 256) % 256;
    digitElement.value = currentValue;
    digitElement.dispatchEvent(new Event('change', { bubbles: true }));
  }
}

class ListView {
  // Initialize the ListView to retrieve the current list of items
  constructor(func) {
    this.index = 0;
    this.func = func;
  }

  // Get the current item in the list
  current() {
    const array = this.func();
    return array[this.index];
  }

  // Go to the previous item in the list
  prev() {
    const array = this.func();
    // Check if a previous item exists
    if (this.index > 0) {
      unmark(array[this.index]);
      --this.index;
      mark(array[this.index]);
    }
    return array[this.index];
  }

  // Go to the next item in the list
  next() {
    const array = this.func();
    // Check if a next item exists
    if (this.index < array.length - 1) {
      unmark(array[this.index]);
      ++this.index;
      mark(array[this.index]);
    }
    return array[this.index];
  }

  // Go to the previous category in the list
  prevCategory() {
    const array = this.func();
    // Check if a previous category exists
    if (this.index > 0) {
      unmark(array[this.index]);
      --this.index;
      mark(array[this.index]);
      // Indicate that there are more categories
      return true;
    }
    // Indicate that there are no more categories
    return false;
  }

  // Go to the next category in the list
  nextCategory() {
    const array = this.func();
    // Check if a next category exists
    if (this.index < array.length - 1) {
      unmark(array[this.index]);
      ++this.index;
      mark(array[this.index]);
      // Indicate that there are more categories
      return true;
    }
    // Indicate that there are no more categories
    return false;
  }

  // Go to the previous option in the list (wrap around)
  prevOption() {
    const array = this.func();
    unmark(array[this.index]);
    this.index = (this.index - 1 + array.length) % array.length;
    mark(array[this.index]);
    return array[this.index];
  }

  // Go to the next option in the list (wrap around)
  nextOption() {
    const array = this.func();
    unmark(array[this.index]);
    this.index = (this.index + 1) % array.length;
    mark(array[this.index]);
    return array[this.index];
  }

  // Go to the previous card in the grid
  prevCard(cardsPerRow) {
    const array = this.func();
    const currentRow = Math.floor(this.index / cardsPerRow);
    // Check if a previous card exists
    if (this.index > 0) {
      unmark(array[this.index]);
      --this.index;
      const newRow = Math.floor(this.index / cardsPerRow);
      mark(array[this.index]);
      // If the row has changed, scroll to the new row
      if (newRow !== currentRow) {
        this.scrollToCardRow(newRow, cardsPerRow);
      }
    }
    return array[this.index];
  }

  // Go to the next card in the grid
  nextCard(cardsPerRow) {
    const array = this.func();
    const currentRow = Math.floor(this.index / cardsPerRow);
    // Check if a next card exists
    if (this.index < array.length - 1) {
      unmark(array[this.index]);
      ++this.index;
      const newRow = Math.floor(this.index / cardsPerRow);
      mark(array[this.index]);
      // If the row has changed, scroll to the new row
      if (newRow !== currentRow) {
        this.scrollToCardRow(newRow, cardsPerRow);
      }
    }
    return array[this.index];
  }

  // Scroll to the row containing the current card
  currentCardRow(cardsPerRow) {
    const array = this.func();
    // Check if there are any card in the current row
    if (!array || array.length === 0) {
      return;
    }
    // Determine the current row based on the index
    const currentRow = Math.floor(this.index / cardsPerRow);
    // Scroll to the row containing the current card
    this.scrollToCardRow(currentRow, cardsPerRow);
  }

  // Go to the previous card row in the grid
  prevCardRow(cardsPerRow) {
    const array = this.func();
    const currentRow = Math.floor(this.index / cardsPerRow);
    // Check if a previous card row exists
    if (currentRow > 0) {
      unmark(array[this.index]);
      this.index = Math.max(0, this.index - cardsPerRow);
      mark(array[this.index]);
      this.scrollToCardRow(currentRow - 1, cardsPerRow);
      // Indicate that there are more card rows
      return true;
    }
    // Indicate that there are no more card rows
    return false;
  }

  // Go to the next card row in the grid
  nextCardRow(cardsPerRow) {
    const array = this.func();
    const rows = Math.ceil(array.length / cardsPerRow);
    const currentRow = Math.floor(this.index / cardsPerRow);
    // Check if a next card row exists
    if (currentRow < rows - 1) {
      unmark(array[this.index]);
      this.index = Math.min(array.length - 1, this.index + cardsPerRow);
      mark(array[this.index]);
      this.scrollToCardRow(currentRow + 1, cardsPerRow);
      // Indicate that there are more card rows
      return true;
    }
    // Indicate that there are no more card rows
    return false;
  }

  // Scroll to a specific card row in the grid
  scrollToCardRow(row, cardsPerRow) {
    const array = this.func();
    const targetCard = array[row * cardsPerRow];
    // Scroll the target card into view smoothly and centered
    if (targetCard) {
      requestAnimationFrame(() => {
        targetCard.scrollIntoView({ behavior: 'smooth', block: 'center' });
      });
    } else {
      console.warn('%c[navigation.js, scrollToCardRow]', 'color: orange;', 'Cannot scroll to the target card row:', row, 'with cardsPerRow:', cardsPerRow);
    }
  }

  // Reset the index to the first item in the list
  reset() {
    this.index = 0;
  }
};

// Define the navigation views and their behaviors
const Views = {
  Hosts: {
    view: new ListView(() => 
      document.getElementById('host-grid').children
    ),
    up: function() {
      // If there are more rows behind, then go to the previous row
      if (this.view.prevCardRow(4)) {
        focusElement(this.view.current());
      } else {
        // If there are no more rows, check if the current item is a host
        const currentItem = resolveElement(this.view.current());
        // Check if the current item is not the Add Host container
        if (currentItem && currentItem.id !== 'addHostContainer') {
          // Navigate to the HostsMenuHighlight view to highlight the host's menu icon
          Navigation.change(Views.HostsMenuHighlight);
          focusElement(Views.HostsMenuHighlight.view.current());
        } else {
          // Set focus on the first navigation item in HostsNav view when transitioning from Add Host container
          Navigation.change(Views.HostsNav);
          focusElement(Views.HostsNav.view.current());
        }
      }
    },
    down: function() {
      // If there are more rows after, then go to the next row
      if (this.view.nextCardRow(4)) {
        focusElement(this.view.current());
      }
    },
    left: function() {
      this.view.prevCard(4);
      focusElement(this.view.current());
    },
    right: function() {
      this.view.nextCard(4);
      focusElement(this.view.current());
    },
    accept: function() {
      const currentItem = resolveElement(this.view.current());
      // Check if the current item is the Add Host container
      if (currentItem && currentItem.id === 'addHostContainer') {
        // Click the Add Host container itself to open the Add Host dialog
        clickElement(currentItem);
      } else {
        // If the current item has children, click the first child element (the host card)
        const hostCard = currentItem.children ? currentItem.children[0] : null;
        clickElement(hostCard);
      }
    },
    back: function() {
      // Show the Exit Moonlight dialog and push the view
      exitAppDialog();
    },
    hover: function() {
      const currentItem = resolveElement(this.view.current());
      // Check if the current item is the Add Host container
      if (currentItem && currentItem.id === 'addHostContainer') {
        // Set focus on the Add Host container itself
        focusElement(currentItem);
      } else {
        // Scroll to the current Host card row to ensure is visible when switching back from another view
        this.view.currentCardRow(4);
        // If the current item has children, set focus on the first child element (the host card)
        const hostCard = currentItem.children ? currentItem.children[0] : null;
        focusElement(hostCard);
      }
    },
    enter: function() {
      mark(this.view.current());
      // Disable the host address text input field when entering the Hosts view
      handleHostTextFieldState(false);
    },
    leave: function() {
      unmark(this.view.current());
    },
  },
  HostsMenuHighlight: {
    view: new ListView(() => {
      // Return the menu button of the currently selected host
      const currentHost = resolveElement(Views.Hosts.view.current());
      // Check if the current host exists and is not the Add Host container
      if (currentHost && currentHost.id !== 'addHostContainer') {
        const menuButton = currentHost.children ? currentHost.children[1] : null;
        return menuButton ? [menuButton] : [];
      }
      // Otherwise, return an empty array
      return [];
    }),
    up: function() {
      // Navigate to the HostsNav view (Settings button)
      Navigation.change(Views.HostsNav);
      focusElement(Views.HostsNav.view.current());
    },
    down: function() {
      // Return to the Hosts view
      Navigation.change(Views.Hosts);
      focusElement(Views.Hosts.view.current());
    },
    accept: function() {
      // Open the host menu dialog (same behavior as CH+)
      const currentHost = resolveElement(Views.Hosts.view.current());
      if (currentHost && currentHost.id !== 'addHostContainer') {
        const menuButton = currentHost.children ? currentHost.children[1] : null;
        // Check if the menu button exists before clicking
        if (menuButton) {
          clickElement(menuButton);
        }
      }
    },
    back: function() {
      // Return to the Hosts view
      Navigation.change(Views.Hosts);
      focusElement(Views.Hosts.view.current());
    },
    hover: function() {
      focusElement(this.view.current());
    },
    enter: function() {
      mark(this.view.current());
    },
    leave: function() {
      unmark(this.view.current());
    },
  },
  HostsNav: {
    view: new ListView(() => {
      // Check if the Update App button exists
      if (document.getElementById('updateAppBtn')) {
        return ['updateAppBtn', 'settingsBtn', 'supportBtn'];
      } else {
        return ['settingsBtn', 'supportBtn'];
      }
    }),
    down: function() {
      // Navigate to the Hosts view
      Navigation.change(Views.Hosts);
      // Set focus on the first navigation item in Hosts view when transitioning from HostsNav view
      focusElement(Views.Hosts.view.current());
    },
    left: function() {
      this.view.prev();
      focusElement(this.view.current());
    },
    right: function() {
      this.view.next();
      focusElement(this.view.current());
    },
    accept: function() {
      clickElement(this.view.current());
    },
    back: function() {
      // Navigate to the Hosts view
      Navigation.change(Views.Hosts);
      // Set focus on the first navigation item in Hosts view when transitioning from HostsNav view
      focusElement(Views.Hosts.view.current());
    },
    hover: function() {
      focusElement(this.view.current());
    },
    enter: function() {
      mark(this.view.current());
    },
    leave: function() {
      unmark(this.view.current());
    },
  },
  AddHostDialog: {
    view: new ListView(() => {
      // Check if the host address field mode switch is enabled
      if (document.getElementById('hostAddressFieldModeSwitch').checked) {
        return ['hostAddressTextInput', 'continueAddHost', 'cancelAddHost'];
      } else {
        return ['hostAddressField1', 'hostAddressField2', 'hostAddressField3', 'hostAddressField4', 'continueAddHost', 'cancelAddHost'];
      }
    }),
    up: function() {
      const hostAddressFieldModeSwitch = document.getElementById('hostAddressFieldModeSwitch');
      // Check if the host address field mode switch is enabled
      if (hostAddressFieldModeSwitch.checked) {
        // If the current item is the action button, go to the first item in the list (hostAddressTextInput)
        this.view.index = 0;
        focusElement(this.view.current());
      } else {
        // Otherwise, increment the host address value of the current numeric field
        adjustHostNumericFieldValue.call(this, 1);
      }
    },
    down: function() {
      const hostAddressFieldModeSwitch = document.getElementById('hostAddressFieldModeSwitch');
      // Check if the host address field mode switch is enabled
      if (hostAddressFieldModeSwitch.checked) {
        // If the current item is the text field, go to the second item in the list (continueAddHost)
        this.view.index = 1;
        focusElement(this.view.current());
      } else {
        // Otherwise, decrement the host address value of the current numeric field
        adjustHostNumericFieldValue.call(this, -1);
      }
    },
    left: function() {
      this.view.prev();
      focusElement(this.view.current());
    },
    right: function() {
      this.view.next();
      focusElement(this.view.current());
    },
    accept: function() {
      const currentItem = elementId(this.view.current());
      // Check if the current item is the host address text input field
      if (currentItem === 'hostAddressTextInput') {
        // Enable the text input field and set focus to it to open the virtual keyboard
        handleHostTextFieldState(true);
        return;
      } else {
        // Disable the text input field and set focus back to the hidden listener element
        handleHostTextFieldState(false);
        clickElement(this.view.current());
      }
    },
    back: function() {
      const currentItem = document.activeElement;
      // Check if the current item is the host address text input field and it is not read-only
      if (currentItem && currentItem.id === 'hostAddressTextInput' && !currentItem.readOnly) {
        // Disable the text input field and set focus back to the hidden listener element
        handleHostTextFieldState(false);
        return;
      } else {
        // Otherwise, click the Cancel button to close the dialog
        resolveElement('cancelAddHost').click();
      }
    },
    hover: function() {
      const currentItem = resolveElement(this.view.current());
      // Check if the current item is either the Continue or Cancel button
      if (currentItem && (currentItem.id === 'continueAddHost' || currentItem.id === 'cancelAddHost')) {
        // Set focus only on the Continue or Cancel button element
        focusElement(currentItem);
      } else {
        // Remove focus from any other focused item element
        blurElement(currentItem);
      }
    },
    enter: function() {
      // Default to host address text input field/numeric field (index 0)
      this.view.index = 0;
      mark(this.view.current());
      focusElement(this.view.current());
    },
    leave: function() {
      unmark(this.view.current());
      blurElement(this.view.current());
    },
  },
  PairingDialog: {
    view: new ListView(() => [
      'cancelPairing'
    ]),
    accept: function() {
      clickElement(this.view.current());
    },
    back: function() {
      resolveElement('cancelPairing').click();
    },
    hover: function() {
      focusElement(this.view.current());
    },
    enter: function() {
      // Default to the only visible Cancel button (index 0)
      this.view.index = 0;
      mark(this.view.current());
      focusElement(this.view.current());
    },
    leave: function() {
      unmark(this.view.current());
      blurElement(this.view.current());
    },
  },
  HostMenuDialog: {
    view: new ListView(() => {
      const actions = ['refreshApps', 'wakeHost', 'deleteHost', 'viewDetails', 'closeHostMenu'];
      return actions.map(action => action === 'closeHostMenu' ? action : action + '-' + Views.HostMenuDialog.hostname);
    }),
    up: function() {
      this.view.prevOption();
      focusElement(this.view.current());
    },
    down: function() {
      this.view.nextOption();
      focusElement(this.view.current());
    },
    accept: function() {
      clickElement(this.view.current());
    },
    back: function() {
      resolveElement('closeHostMenu').click();
    },
    hover: function() {
      focusElement(this.view.current());
    },
    enter: function() {
      // Default to the first button in the menu (index 0)
      this.view.index = 0;
      mark(this.view.current());
      focusElement(this.view.current());
    },
    leave: function() {
      // Remove focus right away, since the dialog is removed after closing
      unmark(this.view.current());
      blurElement(this.view.current());
    },
  },
  AutoWolDialog: {
    view: new ListView(() => [
      'autoWolBtn',
      'cancelAutoWol'
    ]),
    up: function() {
      const currentItem = elementId(this.view.current());
      // Check if the current item is the Cancel button
      if (currentItem === 'cancelAutoWol') {
        this.view.prev();
        focusElement(this.view.current());
      }
    },
    down: function() {
      const currentItem = elementId(this.view.current());
      // Check if the current item is the Auto WOL button
      if (currentItem === 'autoWolBtn') {
        this.view.next();
        focusElement(this.view.current());
      }
    },
    accept: function() {
      clickElement(this.view.current());
    },
    back: function() {
      resolveElement('cancelAutoWol').click();
    },
    hover: function() {
      focusElement(this.view.current());
    },
    enter: function() {
      // Default to Cancel button (index 1) when both switch and button are visible
      this.view.index = 1;
      mark(this.view.current());
      focusElement(this.view.current());
    },
    leave: function() {
      unmark(this.view.current());
      blurElement(this.view.current());
    },
  },
  DeleteHostDialog: {
    view: new ListView(() => [
      'continueDeleteHost',
      'cancelDeleteHost'
    ]),
    left: function() {
      this.view.prev();
      focusElement('continueDeleteHost');
    },
    right: function() {
      this.view.next();
      focusElement('cancelDeleteHost');
    },
    accept: function() {
      clickElement(this.view.current());
    },
    back: function() {
      resolveElement('cancelDeleteHost').click();
    },
    hover: function() {
      focusElement(this.view.current());
    },
    enter: function() {
      // Default to Continue button (index 0) when both buttons are visible
      this.view.index = 0;
      mark(this.view.current());
      focusElement(this.view.current());
    },
    leave: function() {
      unmark(this.view.current());
      blurElement(this.view.current());
    },
  },
  HostDetailsDialog: {
    view: new ListView(() => [
      'closeHostDetails'
    ]),
    accept: function() {
      clickElement(this.view.current());
    },
    back: function() {
      resolveElement('closeHostDetails').click();
    },
    hover: function() {
      focusElement(this.view.current());
    },
    enter: function() {
      // Default to the only visible Close button (index 0)
      this.view.index = 0;
      mark(this.view.current());
      focusElement(this.view.current());
    },
    leave: function() {
      // Remove focus right away, since the dialog is removed after closing
      unmark(this.view.current());
      blurElement(this.view.current());
    },
  },
  MoonlightSupportDialog: {
    view: new ListView(() => [
      'closeAppSupport'
    ]),
    accept: function() {
      clickElement(this.view.current());
    },
    back: function() {
      resolveElement('closeAppSupport').click();
    },
    hover: function() {
      focusElement(this.view.current());
    },
    enter: function() {
      // Default to the only visible Close button (index 0)
      this.view.index = 0;
      mark(this.view.current());
      focusElement(this.view.current());
    },
    leave: function() {
      unmark(this.view.current());
      blurElement(this.view.current());
    },
  },
  Settings: {
    view: new ListView(() => 
      document.querySelector('.settings-categories').children
    ),
    up: function() {
      // If there are more categories behind, then go to the previous category
      if (this.view.prevCategory()) {
        focusElement(this.view.current());
      } else {
        // If there are no more categories, navigate to the SettingsNav view
        Navigation.change(Views.SettingsNav);
        // Set focus on the first navigation item in SettingsNav view when transitioning from Settings view
        focusElement(Views.SettingsNav.view.current());
      }
    },
    down: function() {
      // If there are more categories after, then go to the next category
      if (this.view.nextCategory()) {
        focusElement(this.view.current());
      }
    },
    accept: function() {
      clickElement(this.view.current());
    },
    back: function() {
      resolveElement('goBackBtn').click();
      // Navigate to the HostsNav view
      Navigation.change(Views.HostsNav);
      focusElement('settingsBtn');
    },
    hover: function() {
      focusElement(this.view.current());
    },
    enter: function() {
      mark(this.view.current());
    },
    leave: function() {
      unmark(this.view.current());
    },
  },
  SettingsNav: {
    view: new ListView(() => [
      'goBackBtn',
      'restoreDefaultsBtn'
    ]),
    down: function() {
      // Navigate to the Settings view
      Navigation.change(Views.Settings);
      // Set focus on the first navigation item in Settings view when transitioning from SettingsNav view
      focusElement(Views.Settings.view.current());
    },
    left: function() {
      this.view.prev();
      focusElement(this.view.current());
    },
    right: function() {
      this.view.next();
      focusElement(this.view.current());
    },
    accept: function() {
      const currentItem = resolveElement(this.view.current());
      if (currentItem && currentItem.id === 'goBackBtn') {
        clickElement(currentItem);
        // Navigate to the HostsNav view
        Navigation.change(Views.HostsNav);
        // Set focus to the "Settings" button after navigating to the HostsNav view
        focusElement('settingsBtn');
      } else {
        clickElement(this.view.current());
      }
    },
    back: function() {
      resolveElement('goBackBtn').click();
      // Navigate to the HostsNav view
      Navigation.change(Views.HostsNav);
      // Set focus to the "Settings" button after navigating to the HostsNav view
      focusElement('settingsBtn');
    },
    hover: function() {
      focusElement(this.view.current());
    },
    enter: function() {
      mark(this.view.current());
    },
    leave: function() {
      unmark(this.view.current());
    },
  },
  BasicSettings: {
    view: new ListView(() => [
      'selectResolution',
      'selectFramerate',
      'selectBitrate',
      'framePacingBtn'
    ]),
    up: function() {
      this.view.prevOption();
      focusElement(this.view.current());
    },
    down: function() {
      this.view.nextOption();
      focusElement(this.view.current());
    },
    accept: function() {
      clickElement(this.view.current());
    },
    back: function() {
      // Remove focus from the current element before changing the view
      blurElement(this.view.current());
      // Reset the current settings view before navigating to the next settings view
      resetSettingsView();
      // Navigate to the Settings view
      Navigation.change(Views.Settings);
      // Set focus on the category item in Settings view when transitioning from BasicSettings view
      focusElement(Views.Settings.view.current());
    },
    hover: function() {
      focusElement(this.view.current());
    },
    enter: function() {
      mark(this.view.current());
    },
    leave: function() {
      unmark(this.view.current());
    },
  },
  SelectResolutionMenu: {
    isActive: () => isPopupMenuActive('videoResolutionMenu'),
    view: new ListView(() => 
      document.getElementById('videoResolutionMenu').parentNode.children[3].children[1].children
    ),
    up: function() {
      this.view.prevOption();
    },
    down: function() {
      this.view.nextOption();
    },
    accept: function() {
      clickElement(this.view.current());
      closeActiveVisibleMenu();
      setTimeout(() => focusElement('selectResolution'), 250);
    },
    back: function() {
      closePopupMenu('selectResolution');
      closeActiveVisibleMenu();
      focusElement('selectResolution');
    },
    enter: function() {
      mark(this.view.current());
    },
    leave: function() {
      unmark(this.view.current());
    },
  },
  SelectFramerateMenu: {
    isActive: () => isPopupMenuActive('videoFramerateMenu'),
    view: new ListView(() => 
      document.getElementById('videoFramerateMenu').parentNode.children[3].children[1].children
    ),
    up: function() {
      this.view.prevOption();
    },
    down: function() {
      this.view.nextOption();
    },
    accept: function() {
      clickElement(this.view.current());
      closeActiveVisibleMenu();
      setTimeout(() => focusElement('selectFramerate'), 250);
    },
    back: function() {
      closePopupMenu('selectFramerate');
      closeActiveVisibleMenu();
      focusElement('selectFramerate');
    },
    enter: function() {
      mark(this.view.current());
    },
    leave: function() {
      unmark(this.view.current());
    },
  },
  SelectBitrateMenu: {
    isActive: () => isPopupMenuActive('videoBitrateMenu'),
    view: new ListView(() => 
      document.getElementById('videoBitrateMenu').parentNode.children[3].children[1].children
    ),
    left: function() {
      bitrateSlider.stepDown();
      bitrateSlider.dispatchEvent(new Event('input'));
    },
    right: function() {
      bitrateSlider.stepUp();
      bitrateSlider.dispatchEvent(new Event('input'));
    },
    accept: function() {
      clickElement(this.view.current());
      closeActiveVisibleMenu();
      setTimeout(() => focusElement('selectBitrate'), 250);
    },
    back: function() {
      closePopupMenu('selectBitrate');
      closeActiveVisibleMenu();
      focusElement('selectBitrate');
    },
    enter: function() {
      mark(this.view.current());
    },
    leave: function() {
      unmark(this.view.current());
    },
  },
  InterfaceSettings: {
    view: new ListView(() => [
      'selectLanguage',
      'darkModeBtn',
      'hostAddressFieldModeBtn'
    ]),
    up: function() {
      this.view.prevOption();
      focusElement(this.view.current());
    },
    down: function() {
      this.view.nextOption();
      focusElement(this.view.current());
    },
    accept: function() {
      clickElement(this.view.current());
    },
    back: function() {
      // Remove focus from the current element before changing the view
      blurElement(this.view.current());
      // Reset the current settings view before navigating to the next settings view
      resetSettingsView();
      // Navigate to the Settings view
      Navigation.change(Views.Settings);
      // Set focus on the category item in Settings view when transitioning from InterfaceSettings view
      focusElement(Views.Settings.view.current());
    },
    hover: function() {
      focusElement(this.view.current());
    },
    enter: function() {
      mark(this.view.current());
    },
    leave: function() {
      unmark(this.view.current());
    },
  },
  SelectLanguageMenu: {
    isActive: () => isPopupMenuActive('languageMenu'),
    view: new ListView(() => 
      document.getElementById('languageMenu').parentNode.children[3].children[1].children
    ),
    up: function() {
      this.view.prevOption();
    },
    down: function() {
      this.view.nextOption();
    },
    accept: function() {
	  clickElement(this.view.current());
	  closeActiveVisibleMenu();
	  setTimeout(() => focusElement('selectLanguage'), 250);
    },
    back: function() {
      closePopupMenu('selectLanguage');
      closeActiveVisibleMenu();
      focusElement('selectLanguage');
    },
    enter: function() {
      mark(this.view.current());
    },
    leave: function() {
      unmark(this.view.current());
    },
  },
  HostSettings: {
    view: new ListView(() => [
      'sortAppsListBtn',
      'optimizeGamesBtn',
      'quitAppAfterBtn',
      'removeAllHostsBtn'
    ]),
    up: function() {
      this.view.prevOption();
      focusElement(this.view.current());
    },
    down: function() {
      this.view.nextOption();
      focusElement(this.view.current());
    },
    accept: function() {
      clickElement(this.view.current());
    },
    back: function() {
      // Remove focus from the current element before changing the view
      blurElement(this.view.current());
      // Reset the current settings view before navigating to the next settings view
      resetSettingsView();
      // Navigate to the Settings view
      Navigation.change(Views.Settings);
      // Set focus on the category item in Settings view when transitioning from HostSettings view
      focusElement(Views.Settings.view.current());
    },
    hover: function() {
      focusElement(this.view.current());
    },
    enter: function() {
      mark(this.view.current());
    },
    leave: function() {
      unmark(this.view.current());
    },
  },
  InputSettings: {
    view: new ListView(() => [
      'swapMouseButtonsBtn',
      'rumbleFeedbackBtn',
      'mouseEmulationBtn',
      'flipABfaceButtonsBtn',
      'flipXYfaceButtonsBtn'
    ]),
    up: function() {
      this.view.prevOption();
      focusElement(this.view.current());
    },
    down: function() {
      this.view.nextOption();
      focusElement(this.view.current());
    },
    accept: function() {
      clickElement(this.view.current());
    },
    back: function() {
      // Remove focus from the current element before changing the view
      blurElement(this.view.current());
      // Reset the current settings view before navigating to the next settings view
      resetSettingsView();
      // Navigate to the Settings view
      Navigation.change(Views.Settings);
      // Set focus on the category item in Settings view when transitioning from InputSettings view
      focusElement(Views.Settings.view.current());
    },
    hover: function() {
      focusElement(this.view.current());
    },
    enter: function() {
      mark(this.view.current());
    },
    leave: function() {
      unmark(this.view.current());
    },
  },
  AudioSettings: {
    view: new ListView(() => [
      'selectAudioBackend',
      isAudioOutputDisabled() ? null : 'selectAudioConfig',
      // At most one of these settings is shown at a time, as each one belongs to a single backend,
      // and neither is shown when the audio output is disabled
      isAudioOutputDisabled() ? null : isWebAudioBackendSelected() ? 'selectAudioJitter' : 'audioSyncBtn',
      'playHostAudioBtn',
      isAudioOutputDisabled() ? null : 'decryptHostAudioBtn'
    ].filter(Boolean)),
    up: function() {
      this.view.prevOption();
      focusElement(this.view.current());
    },
    down: function() {
      this.view.nextOption();
      focusElement(this.view.current());
    },
    accept: function() {
      clickElement(this.view.current());
    },
    back: function() {
      // Remove focus from the current element before changing the view
      blurElement(this.view.current());
      // Reset the current settings view before navigating to the next settings view
      resetSettingsView();
      // Navigate to the Settings view
      Navigation.change(Views.Settings);
      // Set focus on the category item in Settings view when transitioning from AudioSettings view
      focusElement(Views.Settings.view.current());
    },
    hover: function() {
      focusElement(this.view.current());
    },
    enter: function() {
      mark(this.view.current());
    },
    leave: function() {
      unmark(this.view.current());
    },
  },
  SelectAudioBackendMenu: {
    isActive: () => isPopupMenuActive('audioBackendMenu'),
    view: new ListView(() => 
      document.getElementById('audioBackendMenu').parentNode.children[3].children[1].children
    ),
    up: function() {
      this.view.prevOption();
    },
    down: function() {
      this.view.nextOption();
    },
    accept: function() {
      clickElement(this.view.current());
      closeActiveVisibleMenu();
      setTimeout(() => focusElement('selectAudioBackend'), 250);
    },
    back: function() {
      closePopupMenu('selectAudioBackend');
      closeActiveVisibleMenu();
      focusElement('selectAudioBackend');
    },
    enter: function() {
      mark(this.view.current());
    },
    leave: function() {
      unmark(this.view.current());
    },
  },
  SelectAudioConfigMenu: {
    isActive: () => isPopupMenuActive('audioConfigMenu'),
    view: new ListView(() => 
      document.getElementById('audioConfigMenu').parentNode.children[3].children[1].children
    ),
    up: function() {
      this.view.prevOption();
    },
    down: function() {
      this.view.nextOption();
    },
    accept: function() {
      clickElement(this.view.current());
      closeActiveVisibleMenu();
      setTimeout(() => focusElement('selectAudioConfig'), 250);
    },
    back: function() {
      closePopupMenu('selectAudioConfig');
      closeActiveVisibleMenu();
      focusElement('selectAudioConfig');
    },
    enter: function() {
      mark(this.view.current());
    },
    leave: function() {
      unmark(this.view.current());
    },
  },
  SelectAudioJitterMenu: {
    isActive: () => isPopupMenuActive('audioJitterMenu'),
    view: new ListView(() => 
      document.getElementById('audioJitterMenu').parentNode.children[3].children[1].children
    ),
    left: function() {
      jitterSlider.stepDown();
      jitterSlider.dispatchEvent(new Event('input'));
    },
    right: function() {
      jitterSlider.stepUp();
      jitterSlider.dispatchEvent(new Event('input'));
    },
    accept: function() {
      clickElement(this.view.current());
      closeActiveVisibleMenu();
      setTimeout(() => focusElement('selectAudioJitter'), 250);
    },
    back: function() {
      closePopupMenu('selectAudioJitter');
      closeActiveVisibleMenu();
      focusElement('selectAudioJitter');
    },
    enter: function() {
      mark(this.view.current());
    },
    leave: function() {
      unmark(this.view.current());
    },
  },
  VideoSettings: {
    view: new ListView(() => [
      'selectCodec',
      'hdrModeBtn',
      'fullRangeBtn',
      'gameModeBtn'
    ]),
    up: function() {
      this.view.prevOption();
      focusElement(this.view.current());
    },
    down: function() {
      this.view.nextOption();
      focusElement(this.view.current());
    },
    accept: function() {
      clickElement(this.view.current());
    },
    back: function() {
      // Remove focus from the current element before changing the view
      blurElement(this.view.current());
      // Reset the current settings view before navigating to the next settings view
      resetSettingsView();
      // Navigate to the Settings view
      Navigation.change(Views.Settings);
      // Set focus on the category item in Settings view when transitioning from VideoSettings view
      focusElement(Views.Settings.view.current());
    },
    hover: function() {
      focusElement(this.view.current());
    },
    enter: function() {
      mark(this.view.current());
    },
    leave: function() {
      unmark(this.view.current());
    },
  },
  SelectCodecMenu: {
    isActive: () => isPopupMenuActive('videoCodecMenu'),
    view: new ListView(() => 
      document.getElementById('videoCodecMenu').parentNode.children[3].children[1].children
    ),
    up: function() {
      this.view.prevOption();
    },
    down: function() {
      this.view.nextOption();
    },
    accept: function() {
      clickElement(this.view.current());
      closeActiveVisibleMenu();
      setTimeout(() => focusElement('selectCodec'), 250);
    },
    back: function() {
      closePopupMenu('selectCodec');
      closeActiveVisibleMenu();
      focusElement('selectCodec');
    },
    enter: function() {
      mark(this.view.current());
    },
    leave: function() {
      unmark(this.view.current());
    },
  },
  AdvancedSettings: {
    view: new ListView(() => [
      'unlockAllFpsBtn',
      'optimizeBitrateBtn',
      'disableWarningsBtn',
      'performanceStatsBtn'
    ]),
    up: function() {
      this.view.prevOption();
      focusElement(this.view.current());
    },
    down: function() {
      this.view.nextOption();
      focusElement(this.view.current());
    },
    accept: function() {
      clickElement(this.view.current());
    },
    back: function() {
      // Remove focus from the current element before changing the view
      blurElement(this.view.current());
      // Reset the current settings view before navigating to the next settings view
      resetSettingsView();
      // Navigate to the Settings view
      Navigation.change(Views.Settings);
      // Set focus on the category item in Settings view when transitioning from AdvancedSettings view
      focusElement(Views.Settings.view.current());
    },
    hover: function() {
      focusElement(this.view.current());
    },
    enter: function() {
      mark(this.view.current());
    },
    leave: function() {
      unmark(this.view.current());
    },
  },
  AboutSettings: {
    view: new ListView(() => [
      'systemInfoBtn',
      'navigationGuideBtn',
      'checkUpdatesBtn',
      'restartAppBtn'
    ]),
    up: function() {
      this.view.prevOption();
      focusElement(this.view.current());
    },
    down: function() {
      this.view.nextOption();
      focusElement(this.view.current());
    },
    accept: function() {
      clickElement(this.view.current());
    },
    back: function() {
      // Remove focus from the current element before changing the view
      blurElement(this.view.current());
      // Reset the current settings view before navigating to the next settings view
      resetSettingsView();
      // Navigate to the Settings view
      Navigation.change(Views.Settings);
      // Set focus on the category item in Settings view when transitioning from AboutSettings view
      focusElement(Views.Settings.view.current());
    },
    hover: function() {
      focusElement(this.view.current());
    },
    enter: function() {
      mark(this.view.current());
    },
    leave: function() {
      unmark(this.view.current());
    },
  },
  NavigationGuideDialog: {
    view: new ListView(() => [
      'closeNavGuide'
    ]),
    accept: function() {
      clickElement(this.view.current());
    },
    back: function() {
      resolveElement('closeNavGuide').click();
    },
    hover: function() {
      focusElement(this.view.current());
    },
    enter: function() {
      // Default to the only visible Close button (index 0)
      this.view.index = 0;
      mark(this.view.current());
      focusElement(this.view.current());
    },
    leave: function() {
      unmark(this.view.current());
      blurElement(this.view.current());
    },
  },
  UpdateMoonlightDialog: {
    view: new ListView(() => [
      'closeUpdateApp'
    ]),
    accept: function() {
      clickElement(this.view.current());
    },
    back: function() {
      resolveElement('closeUpdateApp').click();
    },
    hover: function() {
      focusElement(this.view.current());
    },
    enter: function() {
      // Default to the only visible Close button (index 0)
      this.view.index = 0;
      mark(this.view.current());
      focusElement(this.view.current());
    },
    leave: function() {
      unmark(this.view.current());
      blurElement(this.view.current());
    },
  },
  RestoreDefaultsDialog: {
    view: new ListView(() => [
      'continueRestoreDefaults',
      'cancelRestoreDefaults'
    ]),
    left: function() {
      this.view.prev();
      focusElement('continueRestoreDefaults');
    },
    right: function() {
      this.view.next();
      focusElement('cancelRestoreDefaults');
    },
    accept: function() {
      clickElement(this.view.current());
    },
    back: function() {
      resolveElement('cancelRestoreDefaults').click();
    },
    hover: function() {
      focusElement(this.view.current());
    },
    enter: function() {
      // Default to Continue button (index 0) when both buttons are visible
      this.view.index = 0;
      mark(this.view.current());
      focusElement(this.view.current());
    },
    leave: function() {
      unmark(this.view.current());
      blurElement(this.view.current());
    },
  },
  Apps: {
    view: new ListView(() => 
      document.getElementById('game-grid').children
    ),
    up: function() {
      // If there are more rows behind, then go to the previous row
      if (this.view.prevCardRow(5)) {
        focusElement(this.view.current());
      } else {
        // If there are no more rows, navigate to the AppsNav view
        Navigation.change(Views.AppsNav);
        // Set focus on the first navigation item in AppsNav view when transitioning from Apps view
        focusElement(Views.AppsNav.view.current());
      }
    },
    down: function() {
      // If there are more rows after, then go to the next row
      if (this.view.nextCardRow(5)) {
        focusElement(this.view.current());
      }
    },
    left: function() {
      this.view.prevCard(5);
      focusElement(this.view.current());
    },
    right: function() {
      this.view.nextCard(5);
      focusElement(this.view.current());
    },
    accept: function() {
      clickElement(this.view.current());
    },
    back: function() {
      resolveElement('goBackBtn').click();
    },
    hover: function() {
      // Scroll to the current Apps card row to ensure is visible when switching back from streaming view
      this.view.currentCardRow(5);
    },
    enter: function() {
      mark(this.view.current());
    },
    leave: function() {
      unmark(this.view.current());
    },
  },
  AppsNav: {
    view: new ListView(() => [
      'goBackBtn',
      'quitRunningAppBtn'
    ]),
    down: function() {
      // Navigate to the Apps view
      Navigation.change(Views.Apps);
      // Set focus on the first navigation item in Apps view when transitioning from AppsNav view
      focusElement(Views.Apps.view.current());
    },
    left: function() {
      this.view.prev();
      focusElement(this.view.current());
    },
    right: function() {
      this.view.next();
      focusElement(this.view.current());
    },
    accept: function() {
      clickElement(this.view.current());
    },
    back: function() {
      resolveElement('goBackBtn').click();
    },
    hover: function() {
      focusElement(this.view.current());
    },
    enter: function() {
      mark(this.view.current());
    },
    leave: function() {
      unmark(this.view.current());
    },
  },
  StreamMenuDialog: {
    // The menu options are read from the dialog, so they always match the options defined inside the dialog
    view: new ListView(() => 
      document.querySelectorAll('#streamMenuDialog button')
    ),
    up: function() {
      this.view.prevOption();
      focusElement(this.view.current());
    },
    down: function() {
      this.view.nextOption();
      focusElement(this.view.current());
    },
    accept: function() {
      clickElement(this.view.current());
    },
    back: function() {
      resolveElement('closeStreamMenu').click();
    },
    hover: function() {
      focusElement(this.view.current());
    },
    enter: function() {
      // Default to the first button in the menu (index 0)
      this.view.index = 0;
      mark(this.view.current());
      focusElement(this.view.current());
    },
    leave: function() {
      // Remove focus right away, since the dialog is removed after closing
      unmark(this.view.current());
      blurElement(this.view.current());
    },
  },
  QuitAppDialog: {
    view: new ListView(() => [
      'continueQuitApp',
      'cancelQuitApp'
    ]),
    left: function() {
      this.view.prev();
      focusElement('continueQuitApp');
    },
    right: function() {
      this.view.next();
      focusElement('cancelQuitApp');
    },
    accept: function() {
      clickElement(this.view.current());
    },
    back: function() {
      resolveElement('cancelQuitApp').click();
    },
    hover: function() {
      focusElement(this.view.current());
    },
    enter: function() {
      // Default to Continue button (index 0) when both buttons are visible
      this.view.index = 0;
      mark(this.view.current());
      focusElement(this.view.current());
    },
    leave: function() {
      unmark(this.view.current());
      blurElement(this.view.current());
    },
  },
  WarningDialog: {
    view: new ListView(() => {
      // Dynamically return the visible buttons
      var buttons = [];
      // Check if the Continue button is visible and add it to the buttons array
      if ($('#continueWarning').is(':visible')) {
        buttons.push('continueWarning');
      }
      // Check if the Close button is visible and add it to the buttons array
      if ($('#closeWarning').is(':visible')) {
        buttons.push('closeWarning');
      }
      return buttons;
    }),
    left: function() {
      if ($('#continueWarning').is(':visible') && $('#closeWarning').is(':visible')) {
        this.view.prev();
        focusElement(this.view.current());
      }
    },
    right: function() {
      if ($('#continueWarning').is(':visible') && $('#closeWarning').is(':visible')) {
        this.view.next();
        focusElement(this.view.current());
      }
    },
    accept: function() {
      clickElement(this.view.current());
    },
    back: function() {
      resolveElement('closeWarning').click();
    },
    hover: function() {
      focusElement(this.view.current());
    },
    enter: function() {
      // Default to Continue button (index 0) when both buttons are visible
      // Otherwise default to the only visible Close button (index 0)
      this.view.index = 0;
      mark(this.view.current());
      focusElement(this.view.current());
    },
    leave: function() {
      unmark(this.view.current());
      blurElement(this.view.current());
    },
  },
  RestartMoonlightDialog: {
    view: new ListView(() => [
      'continueRestartApp',
      'cancelRestartApp'
    ]),
    left: function() {
      this.view.prev();
      focusElement('continueRestartApp');
    },
    right: function() {
      this.view.next();
      focusElement('cancelRestartApp');
    },
    accept: function() {
      clickElement(this.view.current());
    },
    back: function() {
      resolveElement('cancelRestartApp').click();
    },
    hover: function() {
      focusElement(this.view.current());
    },
    enter: function() {
      // Default to Continue button (index 0) when both buttons are visible
      this.view.index = 0;
      mark(this.view.current());
      focusElement(this.view.current());
    },
    leave: function() {
      unmark(this.view.current());
      blurElement(this.view.current());
    },
  },
  ExitMoonlightDialog: {
    view: new ListView(() => [
      'continueExitApp',
      'cancelExitApp'
    ]),
    left: function() {
      this.view.prev();
      focusElement('continueExitApp');
    },
    right: function() {
      this.view.next();
      focusElement('cancelExitApp');
    },
    accept: function() {
      clickElement(this.view.current());
    },
    back: function() {
      resolveElement('cancelExitApp').click();
    },
    hover: function() {
      focusElement(this.view.current());
    },
    enter: function() {
      // Default to Continue button (index 0) when both buttons are visible
      this.view.index = 0;
      mark(this.view.current());
      focusElement(this.view.current());
    },
    leave: function() {
      unmark(this.view.current());
      blurElement(this.view.current());
    },
  },
};

const Navigation = (function() {
  let hasFocus = false;

  function loseFocus() {
    if (hasFocus) {
      hasFocus = false;
      Stack.get().leave();
    }
  }

  function focus() {
    if (!hasFocus) {
      hasFocus = true;
      Stack.get().enter();
    }
  }

  function runOp(name) {
    return () => {
      if (!State.isRunning()) {
        return;
      }

      if (!hasFocus) {
        focus();
        return;
      }

      const view = Stack.get();
      if (view[name]) {
        view[name]();
      }
    };
  }

  const Stack = (function() {
    const viewStack = [];

    function get() {
      return viewStack[viewStack.length - 1];
    }

    function push(view, hostname) {
      if (get()) {
        get().leave();
      }
      if (hostname !== undefined) {
        view.hostname = hostname;
      }
      viewStack.push(view);
      get().enter();
    }

    function change(view) {
      get().leave();
      viewStack[viewStack.length - 1] = view;
      get().enter();
    }

    function pop() {
      if (viewStack.length > 1) {
        get().leave();
        viewStack.pop();
        get().enter();
      }
    }

    return {
      get,
      push,
      change,
      pop
    };
  })();

  const State = (function() {
    let running = false;

    function start() {
      if (!running) {
        running = true;
        window.addEventListener('mousemove', loseFocus);
      }
    }

    function stop() {
      if (running) {
        running = false;
        window.removeEventListener('mousemove', loseFocus);
      }
    }

    function isRunning() {
      return running;
    }

    return {
      start,
      stop,
      isRunning
    };
  })();

  return {
    up: runOp('up'),
    down: runOp('down'),
    left: runOp('left'),
    right: runOp('right'),
    accept: runOp('accept'),
    back: runOp('back'),
    hover: runOp('hover'),
    push: Stack.push,
    change: Stack.change,
    pop: Stack.pop,
    start: State.start,
    stop: State.stop,
  };
})();
