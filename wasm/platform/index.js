// Initialize global variables and constants
var appInfo = tizen.application.getAppInfo(); // Retrieve the application information
var platformVer = tizen.systeminfo.getCapability("http://tizen.org/feature/platform.version"); // Retrieve the device platform version
var modelSeries = webapis.productinfo.getModel(); // Retrieve the device model series
var modelName = webapis.productinfo.getRealModel(); // Retrieve the device model name
var modelGroup = webapis.productinfo.getModelCode(); // Retrieve the device model group
var is4kPanel = typeof webapis.productinfo.isUdPanelSupported === 'function' && webapis.productinfo.isUdPanelSupported(); // Check if the device supports 4K panel
var is8kPanel = typeof webapis.productinfo.is8KPanelSupported === 'function' && webapis.productinfo.is8KPanelSupported(); // Check if the device supports 8K panel
var isHdrCapable = webapis.avinfo.isHdrTvSupport(); // Check if the device supports HDR streaming
var maxSupportedWidth = 1920; // Default maximum supported width is set to 1920 pixels
var maxSupportedHeight = 1080; // Default maximum supported height is set to 1080 pixels
try {
  // Check for resolution support based on the device's panel capabilities
  if (is8kPanel) {
    // Check if the physical screen resolution happens to be 8K
    maxSupportedWidth = 7680;
    maxSupportedHeight = 4320;
  } else if (is4kPanel) {
    // Check if the physical screen resolution happens to be 4K
    maxSupportedWidth = 3840;
    maxSupportedHeight = 2160;
  } else {
    // Check if the physical screen resolution happens to be 1440p
    if (window.screen.width >= 2560 || window.screen.height >= 1440) {
      maxSupportedWidth = 2560;
      maxSupportedHeight = 1440;
    }
  }
} catch (e) {
  console.error('%c[index.js]', 'color: red;', 'Error fetching panel capabilities: ' + e.message);
}
var db = null; // Initialize the IndexedDB database variable to null
var indexedDB = null; // Initialize the IndexedDB variable to null
var hosts = {}; // Hosts is an associative array of NvHTTP objects, keyed by server UID
var isHostOpening = false; // Prevents concurrent hostChosen executions, initial value is false
var isHostsLoaded = false; // Indicates if IndexedDB has finished loading hosts
var isSubnetScanFinished = false; // Indicates if the initial subnet scan has completed
var activePolls = {}; // Hosts currently being polled. An associated array of polling IDs, keyed by server UID
var pairingCert; // Loads the generated certificate for pairing, which is generated on the first run of the application
var myUniqueid; // Loads the generated unique ID for client, which is generated on the first run of the application
var api; // The `api` should only be set if we're in a host-specific screen, on the initial screen it should always be null
var isInGame = false; // Flag indicating whether the game has started, initial value is false
var isDialogOpen = false; // Flag indicating whether the dialog is open, initial value is false
var isPairingInProgress = false; // Flag indicating whether a pairing process is in progress, initial value is false
var wasPairingCanceled = false; // Flag indicating whether the current pairing process was canceled by the user, initial value is false
var isGamepadActive = false; // Flag indicating whether the gamepad input is active, initial value is false
var isClickPrevented = false; // Flag indicating whether the click event should be prevented, initial value is false
var pageHiddenTimestamp = 0; // Flag indicating the timestamp calculated since the page was hidden, initial value is 0
var wasStreamStoppedInBackground = false; // Flag indicating whether streaming was stopped while the page was hidden, initial value is false
var _smartHubLocalMessagePort = null; // Local message port for receiving messages from the Smart Hub service
var _smartHubMessagePortListener = null; // Listener ID for the Smart Hub local message port
var _previewApps = {}; // Per-host app cache for Smart Hub Preview: {serverUid: {hostname, address, apps: [{id, title, imageUri}]}}
var _isSmartHubSupported = false; // Flag indicating if Smart Hub Preview is supported on this device
var resFpsWarning = false; // Flag indicating whether the video resolution and frame rate warning message has shown, initial value is false
var bitrateWarning = false; // Flag indicating whether the video bitrate warning message has shown, initial value is false
var audioWarning = false; // Flag indicating whether the audio configuration warning message has shown, initial value is false
var repeatAction = null; // Flag indicating whether the repeat action is set, initial value is null
var lastInvokeTime = 0; // Flag indicating the last invoke time, initial value is 0
var repeatTimeout = null; // Flag indicating whether the repeat timeout is set, initial value is null
var navigationTimeout = null; // Flag indicating whether the navigation timeout is set, initial value is null
const BUILD_TYPE = '__BUILD_TYPE__'; // Placeholder for build type, which should be replaced during the build process
const BUILD_COMMIT = '__BUILD_COMMIT__'; // Placeholder for build commit, which should be replaced during the build process
const REPO_OWNER = '__REPO_OWNER__'; // Placeholder for repository owner, which should be replaced during the build process
const REPO_NAME = '__REPO_NAME__'; // Placeholder for repository name, which should be replaced during the build process
const DB_VERSION = 1.0; // Set the IndexedDB database version to 1.0
const DB_NAME = 'GameStreamingDB'; // Set the IndexedDB database name to 'GameStreamingDB'
const STORE_NAME = 'GameStreamingStore'; // Set the IndexedDB object store name to 'GameStreamingStore'
const REPEAT_DELAY = 350; // Repeat delay set to 350ms (milliseconds)
const REPEAT_INTERVAL = 100; // Repeat interval set to 100ms (milliseconds)
const ACTION_THRESHOLD = 0.5; // Threshold for initial navigation set to 0.5
const NAVIGATION_DELAY = 150; // Navigation delay set to 150ms (milliseconds)
const UPDATE_TIMESTAMP = 'lastUpdateCheck'; // Use the update check timestamp key to determine the last update check
const UPDATE_VERSION = 'latestUpdateVersion'; // // Use the update version key to cache the latest version found
const UPDATE_INTERVAL = 24 * 60 * 60 * 1000; // Automatic check for updates interval is set to 24 hours

// Called after the DOM content has been loaded and the WASM module has been initialized
function attachListeners() {
  // Register loadSystemInfo to run when language is initialized, and every time it changes
  if (window.i18n && typeof window.i18n.onRefresh === 'function') {
    window.i18n.onRefresh(loadSystemInfo);
  } else {
    // Fallback if i18n is not present
    loadSystemInfo();
  }
  // Initialize i18n and handle any errors during initialization
  const i18nInitPromise = (window.i18n && typeof window.i18n.init === 'function')
    ? window.i18n.init().catch((error) => {
      console.warn('%c[index.js, attachListeners]', 'color: orange;', 'Warning: i18n initialization failed: ' + error);
    })
    : Promise.resolve();
  // After i18n initialization, change the UI mode for WASM load and populate the language menu if available
  i18nInitPromise.finally(() => {
    // Change the UI mode to indicate that the WASM module is loading
    changeUiModeForWasmLoad();
    // Populate the language menu if the i18n object is available
    if (window.i18n && typeof window.i18n.populateLanguageMenu === 'function') {
      window.i18n.populateLanguageMenu(saveLanguagePreference);
    }
  });
  // Filter out unsupported video resolutions
  filterUnsupportedResolutions();

  // Attach click event listeners to UI elements for various actions
  $('#addHostContainer').on('click', addHostDialog);
  $('#settingsBtn').on('click', showSettings);
  $('#supportBtn').on('click', appSupportDialog);
  $('#goBackBtn').on('click', showHosts);
  $('#restoreDefaultsBtn').on('click', restoreDefaultsDialog);
  $('#quitRunningAppBtn').on('click', quitAppDialog);
  $('.videoResolutionMenu li:not(.unsupported-resolution)').on('click', saveResolution);
  $('.videoFramerateMenu li').on('click', saveFramerate);
  $('#bitrateSlider').on('input', saveBitrate);
  $('#framePacingSwitch').on('click', saveFramePacing);
  $('#darkModeSwitch').on('click', saveDarkMode);
  $('#hostAddressFieldModeSwitch').on('click', saveHostAddressFieldMode);
  $('#hostAddressTextInput').on('input', updateHostAddrInputValidationState);
  $('#sortAppsListSwitch').on('click', saveSortAppsList);
  $('#optimizeGamesSwitch').on('click', saveOptimizeGames);
  $('#quitAppAfterSwitch').on('click', saveQuitAppAfter);
  $('#removeAllHostsBtn').on('click', deleteAllHostsDialog);
  $('#swapMouseButtonsSwitch').on('click', saveSwapMouseButtons);
  $('#rumbleFeedbackSwitch').on('click', saveRumbleFeedback);
  $('#mouseEmulationSwitch').on('click', saveMouseEmulation);
  $('#flipABfaceButtonsSwitch').on('click', saveFlipABfaceButtons);
  $('#flipXYfaceButtonsSwitch').on('click', saveFlipXYfaceButtons);
  $('.audioBackendMenu li').on('click', saveAudioBackend);
  $('.audioConfigMenu li').on('click', saveAudioConfig);
  $('#audioSyncSwitch').on('click', saveAudioSync);
  $('#jitterSlider').on('input', saveAudioJitter);
  $('#playHostAudioSwitch').on('click', savePlayHostAudio);
  $('#decryptHostAudioSwitch').on('click', saveDecryptHostAudio);
  $('.videoCodecMenu li').on('click', saveVideoCodec);
  $('#hdrModeSwitch').on('click', saveHdrMode);
  $('#fullRangeSwitch').on('click', saveFullRange);
  $('#gameModeSwitch').on('click', saveGameMode);
  $('#unlockAllFpsSwitch').on('click', saveUnlockAllFps);
  $('#optimizeBitrateSwitch').on('click', saveOptimizeBitrate);
  $('#disableWarningsSwitch').on('click', saveDisableWarnings);
  $('#performanceStatsSwitch').on('click', savePerformanceStats);
  $('#navigationGuideBtn').on('click', navigationGuideDialog);
  $('#checkUpdatesBtn').on('click', checkForAppUpdates);
  $('#restartAppBtn').on('click', restartAppDialog);

  // Register click event listeners for menu items
  const registerMenu = (elementId, view) => {
    $(`#${elementId}`).on('click', () => {
      if (view.isActive()) {
        Navigation.pop();
      } else {
        Navigation.push(view);
      }
    });
  }

  // Register menu items with their corresponding views
  registerMenu('selectResolution', Views.SelectResolutionMenu);
  registerMenu('selectFramerate', Views.SelectFramerateMenu);
  registerMenu('selectBitrate', Views.SelectBitrateMenu);
  registerMenu('selectLanguage', Views.SelectLanguageMenu);
  registerMenu('selectAudioBackend', Views.SelectAudioBackendMenu);
  registerMenu('selectAudioConfig', Views.SelectAudioConfigMenu);
  registerMenu('selectAudioJitter', Views.SelectAudioJitterMenu);
  registerMenu('selectCodec', Views.SelectCodecMenu);

  // Attach a resize event listener to the window to handle fullscreen adjustments for the WASM module
  $(window).resize(fullscreenWasmModule);

  // Start the gamepad polling of the UI after the WASM module has been initialized
  Controller.startWatching();
  // Attach a custom event listener for gamepad input changes to handle navigation and actions based on gamepad input
  window.addEventListener('gamepadinputchanged', (e) => {
    // Ignore gamepad UI input events if the streaming session is active
    if (isInGame) {
      return;
    }
    // Set the flag to indicate that the gamepad input is active
    isGamepadActive = true;
    // Retrieve the changes from the gamepad input event detail
    const changes = e.detail.changes;
    // Iterate through each change in the gamepad input
    changes.forEach((change) => {
      const { type, index, pressed, value } = change;
      if (type === 'button') {
        // Handle button mapping
        const buttonMapping = {
          0: () => delayedNavigation(() => Navigation.accept()),
          1: () => delayedNavigation(() => Navigation.back()),
        };
        // Handle D-Pad mapping
        const dPadMapping = {
          12: () => Navigation.up(),
          13: () => Navigation.down(),
          14: () => Navigation.left(),
          15: () => Navigation.right(),
        };
        // Handle button presses
        if (pressed) {
          if (buttonMapping[index]) {
            buttonMapping[index]();
            // Clear repeat action and timeout for non-navigation buttons
            repeatAction = null;
            clearTimeout(repeatTimeout);
          } else if (dPadMapping[index]) {
            dPadMapping[index]();
            // Set repeat action and timeout to the mapped D-Pad button
            repeatAction = dPadMapping[index];
            lastInvokeTime = Date.now();
            repeatTimeout = setTimeout(() => requestAnimationFrame(repeatActionHandler), REPEAT_DELAY);
          }
        } else {
          // Clear repeat action and timeout when button is released
          repeatAction = null;
          clearTimeout(repeatTimeout);
        }
      } else if (type === 'axis') {
        // Handle axis mapping
        const axisMapping = {
          0: (value) => value < -ACTION_THRESHOLD ? (delayedNavigation(() => Navigation.left()), () => Navigation.left()) : 
            value > ACTION_THRESHOLD ? (delayedNavigation(() => Navigation.right()), () => Navigation.right()) : null,
          1: (value) => value < -ACTION_THRESHOLD ? (delayedNavigation(() => Navigation.up()), () => Navigation.up()) : 
            value > ACTION_THRESHOLD ? (delayedNavigation(() => Navigation.down()), () => Navigation.down()) : null,
        };
        // Handle axis movement
        if (axisMapping[index]) {
          const axisValue = axisMapping[index](value);
          if (axisValue && Math.abs(value) > ACTION_THRESHOLD) {
            // Set repeat action and timeout to the mapped axis direction
            repeatAction = axisValue;
            lastInvokeTime = Date.now();
            repeatTimeout = setTimeout(() => requestAnimationFrame(repeatActionHandler), REPEAT_DELAY);
          } else {
            // Clear repeat action and timeout when axis is neutral
            repeatAction = null;
            clearTimeout(repeatTimeout);
          }
        }
      }
    });
  });
}

// Handles the change of interface appearance from light to dark theme
function handleDarkMode() {
  // Find the dark mode switch element by its ID
  const darkModeSwitch = document.getElementById('darkModeSwitch');

  // If the dark mode switch is not found, exit the function early
  if (!darkModeSwitch) {
    return;
  }

  // Toggle the colors palette from light to dark mode based on switch state
  document.documentElement.classList.toggle('dark-mode', darkModeSwitch.checked);
}

// Change the UI mode to indicate that the WASM module is loading
function changeUiModeForWasmLoad() {
  $('#main-layout').removeClass('hide-container');
  $('#main-header').hide();
  $('#main-header').children().hide();
  $('#main-content').children().not('#listener, #wasmSpinner').hide();
  $('#wasmSpinner').css('display', 'inline-block');
  $('#wasmSpinnerLogo').show();
  $('#wasmSpinnerMessage').text(t('Loading Moonlight...'));
}

// Called after the WASM module has been loaded and initialized
function moduleDidLoad() {
  loadHTTPCerts();
}

// Check if the application is running in a forced Game Mode variant based on Tizen AppMetaData
function checkForceGMVariant() {
  try {
    var metaData = tizen.application.getAppMetaData(appInfo.id);
    // Check if the AppMetaData contains the key-value pair indicating forced Game Mode
    if (metaData && metaData.some(m => m.key === 'http://samsung.com/tv/metadata/use.game.mode' && m.value === 'true')) {
      return true;
    }
  } catch (error) {
    console.warn('%c[index.js, checkForceGMVariant]', 'color: orange;', 'Failed to probe AppMetaData for ForceGM check: ', error);
  }
  // Return false if the application is not running in a forced Game Mode variant
  return false;
}

// Formats the build version string based on the build type and commit information
function getBuildVersion(version) {
  // Append pre-release identifier and short commit SHA to the version number for development builds
  if (BUILD_TYPE === 'development' && BUILD_COMMIT) {
    return `${version} (pre-${BUILD_COMMIT})`;
  }
  // Return only the version number without any additional metadata for release builds
  return version;
}

// Handles repeated execution of the current action based on a specified interval
function repeatActionHandler() {
  // Check if repeat action is set and enough time has passed since the last invocation
  if (repeatAction && Date.now() - lastInvokeTime > REPEAT_INTERVAL) {
    repeatAction();
    // Update the last invocation time
    lastInvokeTime = Date.now();
  }
  // Check if repeat action is still set, then schedule the next execution frame
  if (repeatAction) {
    requestAnimationFrame(repeatActionHandler);
  }
}

// Delays navigation-related callback execution after a specified delay
function delayedNavigation(callback) {
  // Clear any existing navigation timeout
  clearTimeout(navigationTimeout);
  // Set a new navigation timeout with the provided callback and delay
  navigationTimeout = setTimeout(callback, NAVIGATION_DELAY);
}

// Updates the host status indicator based on the host's online, offline or paired status
function updateHostStatusIndicator(host) {
  // Find the desired host cell using the server UUID
  var hostCell = document.querySelector('#host-' + host.serverUid);
  var indicator = document.querySelector('#host-status-' + host.serverUid);

  // Update the host cell inactive styling class
  if (hostCell) {
    // Check if the host is currently online
    if (host.online) {
      // If the host is online, show it as active
      hostCell.classList.remove('host-cell-inactive');
    } else {
      // If the host is offline, show it as inactive
      hostCell.classList.add('host-cell-inactive');
    }
  }

  // If the indicator element is not found, exit the function early
  if (!indicator) {
    return;
  }

  // Remove all status indicator classes before applying the new status
  indicator.classList.remove('is-unpaired', 'is-online', 'is-offline');

  // Set the appropriate status indicator based on the host status
  if (host.online === undefined || host.online === null) {
    indicator.style.display = 'none';
    indicator.textContent = '';
  } else if (host.online && !host.paired) {
    indicator.style.display = 'block';
    indicator.textContent = 'lock';
    indicator.classList.add('is-unpaired');
  } else if (host.online) {
    indicator.style.display = 'block';
    indicator.textContent = 'wifi';
    indicator.classList.add('is-online');
  } else {
    indicator.style.display = 'block';
    indicator.textContent = 'warning';
    indicator.classList.add('is-offline');
  }
}

// Begins background polling of the specified host to track its online status and update the UI accordingly
function beginBackgroundPollingOfHost(host) {
  // Clear any existing polling interval for this host before starting a new one.
  // Without this, every call to beginBackgroundPollingOfHost (e.g. on each navigation
  // back to the host view) would leak the old setInterval, causing multiple overlapping
  // poll loops that corrupt the _pollCompletionCallbacks deduplication guard and
  // prevent the host from ever recovering to the online state.
  endBackgroundPollingOfHost(host);
  // Ensure the key exists so the hasOwnProperty check in scheduleNextPoll passes
  activePolls[host.serverUid] = null;

  // Refresh server info before attempting to start background polling of the host
  return host.refreshServerInfo().then(function(ret) {
    console.log('%c[index.js, beginBackgroundPollingOfHost]', 'color: green;', 'Starting background polling of host ' + host.serverUid, host, '\n' + host.toString()); // Logging both object (for console) and toString-ed object (for text logs)
    
    // The fast-path ping succeeded! Mark the host online instantly to prevent the UI from
    // flashing offline in the .finally block, and to skip the redundant 0-delay poll.
    host.online = true;
  }).catch(function(failedRefreshInfo) {
    console.error('%c[index.js, beginBackgroundPollingOfHost]', 'color: red;', 'Error: Failed to refresh server info! Returned error was: ' + failedRefreshInfo + '! Failed server was: ' + '\n', host, '\n' + host.toString()); // Logging both object (for console) and toString-ed object (for text logs)

    // Set host to offline and clear the app list cache
    host.online = false;
    host._memCachedApplist = null;
  }).finally(function() {
    // Update the UI after the network finishes
    updateHostStatusIndicator(host);

    // Reset poll state so that recovery polls from the interval below start with
    // a clean slate. Without this, stale _pollCompletionCallbacks entries from
    // previous (leaked) intervals can block the deduplication guard and prevent
    // pollServer from ever starting a new poll.
    // NOTE: resetting _consecutivePollFailures to 0 here is always safe. If the
    // host was previously online, this counter was already 0 (it is reset to 0 on
    // every successful poll). Online *recovery* (host.online = true) is set
    // unconditionally in pollServer's success callback regardless of this counter;
    // the counter only gates the *offline* direction (host.online = false after
    // >= 2 consecutive failures inside pollServer), so resetting it here does not
    // interfere with future offline detection either.
    host._consecutivePollFailures = 0;
    host._pollCompletionCallbacks = [];

    var scheduleNextPoll = function(delay) {
      // Stop if the poll was canceled (ID removed from activePolls)
      if (!activePolls.hasOwnProperty(host.serverUid)) return;

      activePolls[host.serverUid] = window.setTimeout(function() {
        // In case it was canceled while waiting
        if (!activePolls.hasOwnProperty(host.serverUid)) return;

        host.pollServer(function(returnedHost) {
          // Update the UI after the network finishes
          updateHostStatusIndicator(returnedHost);

          // In case it was canceled while the network request was running
          if (!activePolls.hasOwnProperty(host.serverUid)) return;

          // Schedule the next poll for 5 seconds AFTER this one finished
          scheduleNextPoll(5000);
        });
      }, delay);
    };

    // Check if the host is currently online
    if (host.online) {
      // The host was already online, so start polling in the background now
      scheduleNextPoll(5000);
    } else {
      // The host was offline, so poll immediately to check the host's status
      scheduleNextPoll(0);
    }
  });
}

// Begins background polling of all hosts in the `hosts` object
function startPollingHosts() {
  var pollPromises = [];
  for (var hostUID in hosts) {
    pollPromises.push(beginBackgroundPollingOfHost(hosts[hostUID]));
  }
  return Promise.all(pollPromises);
}

// Stops background polling of the specified host and removes it from the activePolls object
function endBackgroundPollingOfHost(host) {
  console.log('%c[index.js, endBackgroundPollingOfHost]', 'color: green;', 'Stopping background polling of host ' + host.serverUid, host, '\n' + host.toString()); // Logging both object (for console) and toString-ed object (for text logs)
  // Clear the host's polling interval and remove it from the activePolls object, also while the first
  // refresh is still running and the entry is null, otherwise the polling would start anyway when it finishes
  if (activePolls.hasOwnProperty(host.serverUid)) {
    window.clearTimeout(activePolls[host.serverUid]);
    delete activePolls[host.serverUid];
  }
}

// Stops background polling of all hosts in the `hosts` object
function stopPollingHosts() {
  for (var hostUID in hosts) {
    endBackgroundPollingOfHost(hosts[hostUID]);
  }
}

// Displays a short snackbar notification with the given message and the specified timeout duration (2.5 seconds)
function snackbarLog(...args) {
  const translatedMessage = t(...args);
  console.log('%c[index.js, snackbarLog]', 'color: green;', ...args);
  var data = {
    message: translatedMessage,
    timeout: 2500
  };
  document.querySelector('#snackbar').MaterialSnackbar.showSnackbar(data);
}

// Displays a long snackbar notification with the given message and the specified timeout duration (5 seconds)
function snackbarLogLong(...args) {
  const translatedMessage = t(...args);
  console.log('%c[index.js, snackbarLogLong]', 'color: green;', ...args);
  var data = {
    message: translatedMessage,
    timeout: 5000
  };
  document.querySelector('#snackbar').MaterialSnackbar.showSnackbar(data);
}

// Handle layout elements when entering Hosts view
function enterHostsView() {
  console.log('%c[index.js, enterHostsView]', 'color: green;', 'Entering Hosts View...');
  $('#header-title').html(t('Moonlight'));
  $('#header-logo').show();
  $('#main-header').show();
  $('.nav-menu-parent').show();
  $('#updateAppBtn').show();
  $('#settingsBtn').show();
  $('#supportBtn').show();
  $('#host-intro').show();
  $('#main-content').children().not('#listener, #loadingSpinner, #wasmSpinner').show();
  $('#settings-list').hide();
  $('#game-grid').hide();
  $('#goBackBtn').hide();
  $('#restoreDefaultsBtn').hide();
  $('#quitRunningAppBtn').hide();
  $('#connection-warnings').css('display', 'none');
  $('#performance-stats').css('display', 'none');
  $('#main-content').removeClass('fullscreen');
  $('#listener').removeClass('fullscreen');

  Navigation.start();
  Navigation.pop();
  // Stop any existing polls before starting new ones to prevent setInterval leaks.
  // Without this, navigating back to the host view multiple times accumulates
  // duplicate polling intervals for each host, which causes race conditions in
  // _pollCompletionCallbacks and prevents the host from recovering to online.
  stopPollingHosts();
  startPollingHosts();
}

// Show the Hosts grid view with the list of hosts retrieved from the saved hosts
function showHosts() {
  // Stop navigation before showing the loading screen
  Navigation.stop();

  // Hide the main header and content before showing a loading screen
  $('#main-header').children().hide();
  $('#main-header').css({'backgroundColor': 'transparent', 'boxShadow': 'none'});
  $('#settings-list, #game-grid').hide();

  // Show a spinner while the host list loads
  $('#wasmSpinner').css('display', 'inline-block');
  $('#wasmSpinnerLogo').hide();
  $('#wasmSpinnerMessage').text(t('Loading Hosts...'));

  setTimeout(() => {
    // Hide the spinner after successfully retrieving the host list
    $('#wasmSpinner').hide();

    // Show the main header after the loading screen is complete
    $('#main-header').children().show();
    $('#main-header').css({'backgroundColor': 'transparent', 'boxShadow': 'none'});

    // Navigate to the Hosts view
    enterHostsView();
  }, 500);

  setTimeout(() => {
    var lastOpenedHost = localStorage.getItem('lastOpenedHost');
    if (lastOpenedHost && window.Views && Views.Hosts && Views.Hosts.view) {
      var children = Views.Hosts.view.func();
      for (var i = 0; i < children.length; i++) {
        if (children[i].id === 'host-' + lastOpenedHost) {
          Views.Hosts.view.index = i;
          break;
        }
      }
    }
    // Set focus to current item and/or scroll to the current host row
    Navigation.hover();
  }, 500);
}

// Navigate to the Hosts view after the hosts list has fully loaded
function navigateToHostsView() {
  // Scroll to the current host row
  Navigation.hover();
  // Switch to Hosts view
  if (!window.isDialogOpen) {
    Navigation.change(Views.Hosts);
  }
}

// Restores the UI to its normal state after the WASM module has finished loading
function restoreUiAfterWasmLoad() {
  // Stop navigation before showing the loading screen
  Navigation.stop();

  $('#main-header').children().not('#goBackBtn, #restoreDefaultsBtn, #quitRunningAppBtn').show();
  $('#main-content').children().not('#listener, #wasmSpinner, #settings-list, #game-grid').show();
  $('#wasmSpinner').hide();
  $('#loadingSpinner').css('display', 'none');

  // Navigate to the Hosts view
  Navigation.push(Views.Hosts);
  enterHostsView();
  // Set focus to current item and/or scroll to the current host row
  setTimeout(() => Navigation.hover(), 100);

  // Find mDNS host discovered using ServiceFinder (network service discovery)
  // findNvService(function(finder, opt_error) {
  //   if (finder.byService_['_nvstream._tcp']) {
  //     var ips = Object.keys(finder.byService_['_nvstream._tcp']);
  //     for (var i in ips) {
  //       var ip = ips[i];
  //       if (finder.byService_['_nvstream._tcp'][ip]) {
  //         var mDnsDiscoveredHost = new NvHTTP(ip, myUniqueid);
  //         mDnsDiscoveredHost.pollServer(function(returnedDiscoveredHost) {
  //           // Just drop this if the host doesn't respond
  //           if (!returnedDiscoveredHost.online) {
  //             return;
  //           }
  //           if (hosts[returnedDiscoveredHost.serverUid] != null) {
  //             // If we're seeing a host we've already seen before, update it for the current local IP
  //             hosts[returnedDiscoveredHost.serverUid].address = returnedDiscoveredHost.address;
  //             hosts[returnedDiscoveredHost.serverUid].updateExternalAddressIP4();
  //           } else {
  //             // Host must be in the grid before starting background polling
  //             addHostToGrid(returnedDiscoveredHost, true);
  //             beginBackgroundPollingOfHost(returnedDiscoveredHost);
  //           }
  //           saveHosts();
  //         });
  //       }
  //     }
  //   }
  // });

  // Check for a new release update after 10 seconds delay at application startup once every 24 hours
  setTimeout(() => checkForAppUpdatesAtStartup(), 10000);
}

// Handles the selection of a host and manages the connection flow based on the host's status
function hostChosen(host, onSuccessCallback) {
  // Check if a host is already being opened to prevent concurrent executions
  if (isHostOpening) {
    return;
  }

  // Set the flag to indicate that a host is currently being opened
  isHostOpening = true;

  // Check if a pairing request is already in progress to prevent multiple pairing attempts
  if (isPairingInProgress) {
    // Set the flag to indicate that a host is unable to be opened due to an ongoing pairing request
    isHostOpening = false;
    snackbarLogLong('A pairing request is currently in progress. Please wait for it to timeout or finish before trying again.');
    return;
  }
  localStorage.setItem('lastOpenedHost', host.serverUid);

  // If the host is already offline or fails to connect, notify the user.
  if (!host.online) {
    // Set the flag to indicate that a host is unable to be opened due to being offline or failing to connect
    isHostOpening = false;
    // Only show the Wake PC dialog if the user has explicitly enabled per-host Auto WOL toggle
    if (host.autoWolEnabled === true) {
      autoWolDialog(host, function() {
        // Indicate that the host is now online on success callback
        if (onSuccessCallback) {
          onSuccessCallback();
        } else {
          // Re-call the function to proceed normally after the host has been woken up
          hostChosen(host);
        }
      });
    } else {
      // Let the user know what to do to bring the host back online and until then, we'll be back to the previous view.
      console.error('%c[index.js, hostChosen]', 'color: red;', 'Error: Connection to host failed or host is offline!');
      snackbarLogLong('Failed to connect to %1$s. Ensure Sunshine is running on your host PC or GameStream is enabled in GeForce Experience SHIELD settings.', 'the host');
    }
    return;
  }

  // Avoid delay from other polling during pairing
  stopPollingHosts();

  api = host;
  // If the host is not yet paired or has been removed from the server, go to the pairing flow
  if (!host.paired) {
    // Continue with the pairing flow
    pairingDialog(host, function() {
      // After pairing the host, save the host object
      saveHosts();
      // Show the apps list and navigate to the Apps view
      Navigation.push(Views.Apps);
      showApps(host).then(() => navigateToAppsView()).catch(console.error).finally(() => {
        // Reset the flag to indicate that a host failed to show apps list
        isHostOpening = false;
      });
    }, function() {
      // Reset the flag to indicate that a host failed due to unsuccessful pairing
      isHostOpening = false;
      // Resume background polling after the pairing flow
      startPollingHosts();
    });
  } else {
    // But if the host is already paired and online, then we show the apps list and navigate to the Apps view as usual
    Navigation.push(Views.Apps);
    showApps(host).then(() => navigateToAppsView()).catch(console.error).finally(() => {
      // Reset the flag to indicate that a host failed to show apps list
      isHostOpening = false;
    });
  }
}

// Handles the change of input mode based on the state of the host address field mode switch
function handleHostAddressFieldMode() {
  // Finds the existing switch, input field, and select fields elements
  const hostAddressFieldModeSwitch = document.getElementById('hostAddressFieldModeSwitch');
  const hostAddressInputField = document.getElementById('hostAddressInputField');
  const hostAddressSelectFields = document.getElementById('hostAddressSelectFields');
  const hostAddressTextInput = document.getElementById('hostAddressTextInput');
  const textField = hostAddressTextInput ? hostAddressTextInput.closest('.mdl-textfield') : null;

  // Checks if the host address field mode switch is checked
  if (hostAddressFieldModeSwitch.checked) {
    // Shows the input field and hides the select field
    hostAddressInputField.style.display = 'block';
    hostAddressSelectFields.style.display = 'none';
    // Update the validation state of the host address input field when switching back to text input
    updateHostAddrInputValidationState();
  } else {
    // Hides the input field and shows the select field
    hostAddressInputField.style.display = 'none';
    hostAddressSelectFields.style.display = 'block';
    // Check if the text input field and its parent text field element exist
    if (hostAddressTextInput && textField) {
      // Clear any existing validation messages and styles when switching to select fields
      hostAddressTextInput.setCustomValidity('');
      textField.classList.remove('is-invalid');
    }
  }
}

// Populates the select host address fields with options from a specified range
function populateSelectFields(element, start, end, selectedValue) {
  // Iterate through the range from start to end
  for (let i = start; i <= end; i++) {
    // Create a new option element
    const option = document.createElement('option');
    // Set the value and text of the option to the current iteration value
    option.value = i;
    option.text = i;
    // Checks if the current iteration value matches the selected value
    if (i === selectedValue) {
      // Mark the option as selected
      option.selected = true;
    }
    // Append the created option to the select element
    element.appendChild(option);
  }
}

// Initialize the host address fields with predefined values
function initializeHostAddressFieldsValue() {
  // Find the existing host address input text field and select fields elements
  const hostAddressInput = document.getElementById('hostAddressTextInput');
  const hostAddrSelectFields = [
    { element: 'hostAddressField1', selectedValue: 192 },
    { element: 'hostAddressField2', selectedValue: 168 },
    { element: 'hostAddressField3', selectedValue: 0 },
    { element: 'hostAddressField4', selectedValue: 0 },
  ];
  
  // Check if the text input field exists
  if (hostAddressInput) {
    // Clear the text input field value
    hostAddressInput.value = ''; 
  }

  // Populate each host address select field with the predefined values
  hostAddrSelectFields.forEach(selectField => {
    const selectEl = document.getElementById(selectField.element);
    populateSelectFields(selectEl, 0, 255, selectField.selectedValue);
  });
}

// Filter out unsupported video resolutions from the resolution menu based on the maximum supported width
function filterUnsupportedResolutions() {
  // Iterate through each list item in the video resolution menu
  $('.videoResolutionMenu li').each(function() {
    var resData = $(this).data('value');
    // Check if the resolution data is available
    if (resData) {
      var resWidth = parseInt(resData.split(':')[0], 10);
      // If the resolution width exceeds the maximum supported width, mark it as unsupported
      if (resWidth > maxSupportedWidth) {
        $(this).addClass('unsupported-resolution');
        $(this).attr('disabled', 'disabled');
        $(this).text($(this).text() + t(' [Unsupported]'));
      }
    }
  });
}

// Validate the given port number to ensure it's an integer within the acceptable range
function isValidPort(port) {
  // Check if the port is an integer and falls within the valid range of 1 to 65535
  return Number.isInteger(port) && port > 0 && port <= 65535;
}

// Validate the given host address to ensure it follows the correct format and value range
function isValidHostAddress(address) {
  // Check if the host address is empty
  if (!address) {
    return false;
  }

  // IPv4 regex pattern to match valid IPv4 addresses
  const ipv4Regex = /^(?:(?:25[0-5]|2[0-4][0-9]|[01]?[0-9][0-9]?)\.){3}(?:25[0-5]|2[0-4][0-9]|[01]?[0-9][0-9]?)$/;

  // IPv6 regex pattern to match valid IPv6 addresses
  const ipv6Regex = /^(([0-9a-fA-F]{1,4}:){7,7}[0-9a-fA-F]{1,4}|([0-9a-fA-F]{1,4}:){1,7}:|([0-9a-fA-F]{1,4}:){1,6}:[0-9a-fA-F]{1,4}|([0-9a-fA-F]{1,4}:){1,5}(:[0-9a-fA-F]{1,4}){1,2}|([0-9a-fA-F]{1,4}:){1,4}(:[0-9a-fA-F]{1,4}){1,3}|([0-9a-fA-F]{1,4}:){1,3}(:[0-9a-fA-F]{1,4}){1,4}|([0-9a-fA-F]{1,4}:){1,2}(:[0-9a-fA-F]{1,4}){1,5}|[0-9a-fA-F]{1,4}:((:[0-9a-fA-F]{1,4}){1,6})|:((:[0-9a-fA-F]{1,4}){1,7}|:))$/;

  // Hostname regex (FQDN or short hostname) to match valid hostnames
  const hostnameRegex = /^(([a-zA-Z0-9]|[a-zA-Z0-9][a-zA-Z0-9\-]*[a-zA-Z0-9])\.)*([A-Za-z0-9]|[A-Za-z0-9][A-Za-z0-9\-]*[A-Za-z0-9])$/;

  // Return true if the address matches any of the valid formats (IPv4, IPv6, or hostname)
  return ipv4Regex.test(address) || ipv6Regex.test(address) || hostnameRegex.test(address);
}

// Validate the given raw input to check if it's a valid host address with an optional port
function isPotentialAddrWithOptionalPort(rawInput) {
  // Trim the input to remove leading and trailing whitespace
  const input = (rawInput || '').trim();

  // If the input is empty, allow the user to start typing the host address
  if (!input) {
    return true;
  }

  // Relaxed validation while typing: allow alphanumeric, dots, hyphens, colons, and brackets
  return /^[a-zA-Z0-9.:\[\]\-]*$/.test(input);
}

// Update the validation state of the host address input field based on the current value
function updateHostAddrInputValidationState() {
  // Find the existing host address input text field and switch elements
  const hostAddressInput = document.getElementById('hostAddressTextInput');
  const textField = hostAddressInput ? hostAddressInput.closest('.mdl-textfield') : null;
  const hostAddrSwitchEnabled = $('#hostAddressFieldModeSwitch').prop('checked');

  // Skip validation if text input is missing or if the toggle switch is unchecked
  if (!hostAddressInput || !textField || !hostAddrSwitchEnabled) {
    return;
  }

  // Get the current value of the input field
  const inputValue = hostAddressInput.value;
  const isPotentialValue = isPotentialAddrWithOptionalPort(inputValue);

  // Check if the input value is empty
  if (!inputValue.trim()) {
    // Clear any existing validation messages and styles
    hostAddressInput.setCustomValidity('');
    textField.classList.remove('is-invalid');
    return;
  }

  // Check if the input value is a valid host address with an optional port
  if (isPotentialValue) {
    // Clear any existing validation messages and styles
    hostAddressInput.setCustomValidity('');
    textField.classList.remove('is-invalid');
  } else {
    // Apply validation error message and styles if the input value is invalid
    hostAddressInput.setCustomValidity('invalid-host');
    textField.classList.add('is-invalid');
  }
}

// Parse the given raw input to extract the host address and optional port with validation
function parseHostAndPortInput(rawInput) {
  // Trim the input to remove leading and trailing whitespace
  const input = (rawInput || '').trim();

  // If the input is empty, return an error message
  if (!input) {
    return { valid: false, error: t('Please enter a valid host address!') };
  }

  let hostPart = input;
  let portPart = '';

  // Check for IPv6 with port like [fe80::1]:47989
  const ipv6PortMatch = input.match(/^\[(.*)\]:(\d+)$/);
  // Check for IPv6 surrounded by brackets without port like [fe80::1]
  const ipv6BracketMatch = input.match(/^\[(.*)\]$/);

  // Check if the input matches the IPv6 with port format
  if (ipv6PortMatch) {
    // Extract the host and port from input
    hostPart = ipv6PortMatch[1];
    portPart = ipv6PortMatch[2];
  } else if (ipv6BracketMatch) {
    // Extract the host from input
    hostPart = ipv6BracketMatch[1];
  } else {
    // Otherwise, extract the host and port from input matching the IPv4 or hostname format
    const firstColon = input.indexOf(':');
    const lastColon = input.lastIndexOf(':');
    // If there is exactly one colon, split the input into host and port parts
    if (firstColon > 0 && firstColon === lastColon) {
      hostPart = input.substring(0, firstColon).trim();
      portPart = input.substring(firstColon + 1).trim();
    } else {
      hostPart = input;
    }
  }

  // If the host address part is empty, return an error message
  if (!hostPart) {
    return { valid: false, error: t('Please enter a valid host address!') };
  }

  // If the entered host address is not a valid IPv4/IPv6 address or hostname, return an error message
  if (!isValidHostAddress(hostPart)) {
    return { valid: false, error: t('Please enter a valid host address!') };
  }

  // If a port part is provided, validate it
  if (portPart) {
    // If the entered port is not numeric or is out of the valid range, return an error message
    if (!/^\d{1,5}$/.test(portPart)) {
      return { valid: false, error: t('Port must be a numeric value between 1 and 65535!') };
    }
    // Parse the port part as an integer
    const parsedPort = parseInt(portPart, 10);
    // If the parsed port is not a valid port number, return an error message
    if (!isValidPort(parsedPort)) {
      return { valid: false, error: t('Please enter a valid port number between 1 and 65535!') };
    }
    // If all validations pass, return the parsed host address and port
    return { valid: true, addr: hostPart, port: parsedPort };
  }

  // If no port is provided, return the parsed host address with the default port
  return { valid: true, addr: hostPart, port: 47989 };
}

// If the `Add Host` container is selected, then show the Add Host dialog to enter the connection details
function addHostDialog() {
  // Abort any ongoing subnet scan to prevent conflicts with the Add Host dialog
  if (typeof window.abortSubnetScan === 'function') {
    window.abortSubnetScan();
  }

  // Find the existing overlay and dialog elements
  var dialogOverlay = $('#addHostDialogOverlay');
  var dialogElement = $('#addHostDialog');

  // Function to clean up the Add Host dialog and return to the previous view
  var cleanupDialog = function() {
    console.log('%c[index.js, addHostDialog]', 'color: green;', 'Closing app dialog and returning.');
    // Hide the overlay and close the dialog
    dialogOverlay.css('display', 'none');
    dialogElement[0].close();
    isDialogOpen = false;
    Navigation.pop();
  };

  // Function to handle the input state by initializing host address fields and updating validation
  var handleInputState = function() {
    initializeHostAddressFieldsValue();
    updateHostAddrInputValidationState();
  };

  // Set up the Cancel button
  $('#cancelAddHost').off('click').on('click', function() {
    // Clean up the dialog and return to the previous view
    cleanupDialog();
    // Re-enable the Continue button after canceling the operation
    $('#continueAddHost').removeClass('mdl-button--disabled').prop('disabled', false);
    // Update the validation state and re-initialize the host address fields
    handleInputState();
  });

  // Set up the Continue button
  $('#continueAddHost').off('click').on('click', function() {
    console.log('%c[index.js, addHostDialog]', 'color: green;', 'Adding host, closing app dialog, and returning.');
    // Get the host address value from the input field or select fields
    var inputHost;
    if ($('#hostAddressFieldModeSwitch').prop('checked')) {
      inputHost = $('#hostAddressTextInput').val();
    } else {
      var hostAddressField1 = $('#hostAddressField1').val();
      var hostAddressField2 = $('#hostAddressField2').val();
      var hostAddressField3 = $('#hostAddressField3').val();
      var hostAddressField4 = $('#hostAddressField4').val();
      inputHost = hostAddressField1 + '.' + hostAddressField2 + '.' + hostAddressField3 + '.' + hostAddressField4;
    }
    // Get the host address and port from the input and validate them
    var parsedHostInput;
    if ($('#hostAddressFieldModeSwitch').prop('checked')) {
      // Text input field allows the user to enter a host address with an optional port, so we need to parse it accordingly
      parsedHostInput = parseHostAndPortInput(inputHost);
    } else {
      // Select fields only provide IP octets, so always use default HTTP port
      parsedHostInput = { valid: true, addr: inputHost, port: 47989 };
    }
    // If the input is invalid, show an error message and return early
    if (!parsedHostInput.valid) {
      snackbarLog(parsedHostInput.error);
      return;
    }
    // Disable the Continue button to prevent multiple connection requests
    setTimeout(() => {
      // Add disabled state after 2 seconds
      $('#continueAddHost').addClass('mdl-button--disabled').prop('disabled', true);
      // Restore the navigation focus state after disabling the button
      Navigation.hover();
      // Re-enable the Continue button after 12 seconds
      setTimeout(() => {
        $('#continueAddHost').removeClass('mdl-button--disabled').prop('disabled', false);
        // Restore the navigation focus state after re-enabling the button
        Navigation.hover();
      }, 12000);
    }, 2000);
    // Send a connection request to the Host object based on the given host address
    var _nvhttpHost = new NvHTTP(parsedHostInput.addr, myUniqueid, parsedHostInput.addr);
    _nvhttpHost.httpPort = parsedHostInput.port;
    console.log('%c[index.js, addHostDialog]', 'color: green;', 'Sending connection request to host address ' + _nvhttpHost.hostname);
    _nvhttpHost.refreshServerInfoAtAddress(parsedHostInput.addr).then(function(success) {
      snackbarLog('Connecting to %1$s...', _nvhttpHost.hostname);
      // Close the dialog if the user has provided the host address
      cleanupDialog();
      // Avoid delay from other polling during pairing
      stopPollingHosts();
      // Check if we already have record of this host. If so, we'll
      // need the PPK string to ensure our pairing status is accurate.
      if (hosts[_nvhttpHost.serverUid] != null) {
        // Update the addresses
        hosts[_nvhttpHost.serverUid].address = _nvhttpHost.address;
        hosts[_nvhttpHost.serverUid].userEnteredAddress = _nvhttpHost.userEnteredAddress;
        hosts[_nvhttpHost.serverUid].httpPort = _nvhttpHost.httpPort;
        // Use the host in the array directly to ensure the PPK propagates after pairing
        pairingDialog(hosts[_nvhttpHost.serverUid], function() {
          saveHosts();
          startPollingHosts();
        }, function() {
          // Resume background polling after the pairing flow
          startPollingHosts();
        });
      } else {
        pairingDialog(_nvhttpHost, function() {
          // Add the host to the grid after successful pairing
          addHostToGrid(_nvhttpHost);
          saveHosts();
          startPollingHosts();
        }, function() {
          // Resume background polling after the pairing flow
          startPollingHosts();
        });
      }
      // Re-enable the Continue button after successful processing
      $('#continueAddHost').removeClass('mdl-button--disabled').prop('disabled', false);
      // Restore the navigation focus state after re-enabling the button
      Navigation.hover();
      // Update the validation state and re-initialize the host address fields
      handleInputState();
    }.bind(this), function(failure) {
      console.error('%c[index.js, addHostDialog]', 'color: red;', 'Error: Failed API object:\n', _nvhttpHost, '\n' + _nvhttpHost.toString()); // Logging both object (for console) and toString-ed object (for text logs)
      snackbarLogLong('Failed to connect to %1$s. Ensure Sunshine is running on your host PC or GameStream is enabled in GeForce Experience SHIELD settings.', _nvhttpHost.hostname || t('the host'));
      // Re-enable the Continue button after failure processing
      $('#continueAddHost').removeClass('mdl-button--disabled').prop('disabled', false);
      // Restore the navigation focus state after re-enabling the button
      Navigation.hover();
      // Update the validation state and re-initialize the host address fields
      handleInputState();
    }.bind(this));
  });

  // Check if the dialog element does not support the showModal method
  if (!dialogElement[0].showModal) {
    // Register the dialog with dialogPolyfill to enable modal functionality for older browsers
    dialogPolyfill.registerDialog(dialogElement[0]);
  }

  // Show the dialog and push the view
  dialogOverlay.css('display', 'flex');
  dialogElement[0].showModal();
  isDialogOpen = true;
  Navigation.push(Views.AddHostDialog);
  // Initialize the host address fields and validation state
  handleInputState();
  // Remove focus from any current active element
  document.activeElement.blur();
}

// Show the Pairing dialog before pairing with the given NvHTTP host object. Returns whether the pairing was successful or failed.
function pairingDialog(nvhttpHost, onSuccess, onFailure) {
  // Abort any ongoing subnet scan to prevent conflicts with the Pairing dialog
  if (typeof window.abortSubnetScan === 'function') {
    window.abortSubnetScan();
  }

  // Ensure that the onFailure callback is defined
  if (!onFailure) {
    onFailure = function() {}
  }

  // Check if the pairing certificate is generated and available
  if (!pairingCert) {
    console.warn('%c[index.js, pairingDialog]', 'color: orange;', 'Warning: Pairing certificate is not generated yet. Please ensure Wasm is initialized properly!');
    snackbarLogLong('Something went wrong with the pairing certificate. Please try pairing with the host PC again.');
    onFailure();
    return;
  }

  nvhttpHost.pollServer(function(returnedNvHTTPHost) {
    if (!returnedNvHTTPHost.online) {
      console.error('%c[index.js, pairingDialog]', 'color: red;', 'Error: Failed to connect to ' + nvhttpHost.hostname + '. Ensure your host PC is online!', nvhttpHost, '\n' + nvhttpHost.toString()); // Logging both object (for console) and toString-ed object (for text logs)
      snackbarLogLong('Failed to connect to %1$s. Ensure Sunshine is running on your host PC or GameStream is enabled in GeForce Experience SHIELD settings.', nvhttpHost.hostname || t('the host'));
      onFailure();
      return;
    }

    // If the host is already paired, we can skip the pairing process and call onSuccess directly
    if (nvhttpHost.paired) {
      onSuccess();
      return;
    }

    // If the host is currently in a game session, we cannot pair with it. Notify the user and call onFailure.
    if (nvhttpHost.currentGame != 0) {
      snackbarLogLong('%1$s is currently in a game session. Please quit the running app or restart the computer, then try again.', nvhttpHost.hostname);
      onFailure();
      return;
    }

    // Find the existing overlay and dialog elements
    var dialogOverlay = $('#pairingDialogOverlay');
    var dialogElement = $('#pairingDialog');
    var randomNumber = String('0000' + (Math.random() * 10000 | 0)).slice(-4);

    // Reset the button text to their default state
    $('#cancelPairing').text(t('Cancel'));

    // Change the dialog text element to include the random PIN number
    $('#pairingDialogText').html(
      t('Please enter the following PIN on the target PC: %1$s<br><br>', randomNumber) + 
      t('If your host PC is running Sunshine (all GPUs), navigate to the Sunshine Web UI to enter the PIN.<br><br>') + 
      t('Alternatively, if your host PC has NVIDIA GameStream (NVIDIA-only), navigate to the GeForce Experience to enter the PIN.<br><br>') + 
      t('This dialog will close once the pairing is complete.')
    );

    // Set the pairing state flags to indicate that pairing is in progress and not canceled
    isPairingInProgress = true;
    wasPairingCanceled = false;

    // Function to clean up the Pairing dialog and return to the previous view
    var cleanupDialog = function() {
      console.log('%c[index.js, pairingDialog]', 'color: green;', 'Closing app dialog and returning.');
      // Hide the overlay and close the dialog
      dialogOverlay.css('display', 'none');
      dialogElement[0].close();
      isDialogOpen = false;
      Navigation.pop();
    };

    // Set up the Cancel button
    $('#cancelPairing').off('click').on('click', function() {
      // Cancel pairing request
      sendMessage('cancelRequest', []);
      wasPairingCanceled = true;
      // Clean up the dialog and return to the previous view
      cleanupDialog();
    });

    // Check if the dialog element does not support the showModal method
    if (!dialogElement[0].showModal) {
      // Register the dialog with dialogPolyfill to enable modal functionality for older browsers
      dialogPolyfill.registerDialog(dialogElement[0]);
    }

    // Show the dialog and push the view
    dialogOverlay.css('display', 'flex');
    dialogElement[0].showModal();
    isDialogOpen = true;
    Navigation.push(Views.PairingDialog);

    console.log('%c[index.js, pairingDialog]', 'color: green;', 'Sending pairing request to ' + nvhttpHost.hostname + ' with PIN ' + randomNumber);
    nvhttpHost.pair(randomNumber).then(function() {
      isPairingInProgress = false;
      snackbarLog('Successfully paired with %1$s', nvhttpHost.hostname);
      // Close the dialog if the pairing was successful
      cleanupDialog();
      onSuccess();
    }, function(failedPairing) {
      isPairingInProgress = false;
      // Check if the pairing was canceled to avoid showing a duplication dialog or error message
      if (wasPairingCanceled) {
        console.log('%c[index.js, pairingDialog]', 'color: green;', 'Ignored pairing failure due to cancellation.');
        // Still let the caller recover, so the host can be selected again and the hosts are polled again
        onFailure();
        return;
      }
      console.error('%c[index.js, pairingDialog]', 'color: red;', 'Error: Failed API object:\n', nvhttpHost, '\n' + nvhttpHost.toString()); // Logging both object (for console) and toString-ed object (for text logs)
      snackbarLog('Failed to pair with %1$s', nvhttpHost.hostname);
      // Change the button text to "Close" to indicate that the user can acknowledge the failure
      $('#cancelPairing').text(t('Close'));
      // If the host is already in a streaming session or failed during pairing,
      // change the dialog text element to include the hostname and display the returned error message
      if (nvhttpHost.currentGame != 0) {
        $('#pairingDialogText').html(
          t('Error: %1$s is currently busy!<br><br>You must stop the running app in order to pair with the host.', escapeHTML(nvhttpHost.hostname))
        );
      } else {
        $('#pairingDialogText').html(
          t('Error: Failed to pair with %1$s.<br><br>Please, try pairing with the host again.', escapeHTML(nvhttpHost.hostname))
        );
      }
      onFailure();
    });
  });
}

// Show the Auto Wake-on-LAN dialog for the given host and handle the success or cancel callbacks
function autoWolDialog(host, onSuccess, onCancel) {
  // Find the existing overlay and dialog elements
  var dialogOverlay = $('#autoWolDialogOverlay');
  var dialogElement = $('#autoWolDialog');

  // Reset the button text to their default state
  $('#cancelAutoWol').text(t('Cancel'));

  // Set the initial flag values for polling, timeout, and failure state
  var isPolling = true;
  var pollTimeout = null;
  var hasFailed = false;

  // Function to clean up the Auto WOL dialog and return to the previous view
  var cleanupDialog = function() {
    console.log('%c[index.js, autoWolDialog]', 'color: green;', 'Closing app dialog and returning.');
    // Hide the overlay and close the dialog
    dialogOverlay.css('display', 'none');
    dialogElement[0].close();
    isDialogOpen = false;
    Navigation.pop();
  };

  // Function to stop polling tasks and clear any pending timeouts
  var stopPollingTasks = function() {
    isPolling = false;
    // Clear any pending poll timeout to prevent further polling
    if (pollTimeout) {
      clearTimeout(pollTimeout);
    }
    // Abort any ongoing subnet scan to prevent conflicts with the Auto WOL dialog
    if (typeof abortSubnetScan === 'function') {
      abortSubnetScan();
    }
  };

  // Set up the Cancel button
  $('#cancelAutoWol').off('click').on('click', function() {
    // Stop polling tasks and clean up the dialog when the 'Cancel' button is pressed
    if (hasFailed) {
      console.error('%c[index.js, autoWolDialog]', 'color: red;', 'Wake-on-LAN request failed: ' + errorMessage);
    } else {
      console.log('%c[index.js, autoWolDialog]', 'color: green;', 'Wake-on-LAN request canceled by user.');
    }
    // Clean up the dialog and return to the previous view
    cleanupDialog();
    // Stop polling tasks and pending timeouts
    stopPollingTasks();
    // Call the onCancel callback if provided to notify that the user canceled the operation
    if (onCancel) {
      onCancel();
    }
  });

  // Set the checkbox state based on the host's autoWolEnabled property
  if (host.autoWolEnabled === true) {
    document.querySelector('#autoWolBtn').MaterialSwitch.on();
  } else {
    document.querySelector('#autoWolBtn').MaterialSwitch.off();
  }

  // Set up the Auto WOL switch
  $('#autoWolSwitch').off('change').on('change', function() {
    host.autoWolEnabled = $(this).prop('checked');
    console.log('%c[index.js, autoWolDialog]', 'color: green;', 'Host auto WOL property set to: ' + host.autoWolEnabled);
    saveHosts();
  });

  // Function to send a Wake-on-LAN request to the host and handle the response
  var sendWakeRequest = function() {
    // Update the dialog text dynamically
    $('#autoWolDialogText').html(t('Sending a Wake-on-LAN request to %1$s...', escapeHTML(host.hostname)));
    // Send the Wake-on-LAN request to the host and handle the response
    host.sendWOL().then(function(msg) {
      // Log the message if provided for debugging purposes
      if (msg) {
        console.log('%c[index.js, autoWolDialog]', 'color: green;', msg);
      }
      // Replace the dialog text with the loading message and provide instructions to the user
      $('#autoWolDialogText').html(
        t('Wake-on-LAN request sent to %1$s.', escapeHTML(host.hostname)) + '<br><br>' +
        t('Waiting for the host PC to wake up and connect to the network...')
      );
      // Start the polling loop to continuously check the host's status until it comes online or polling is stopped
      var pollLoop = function() {
        // If polling has been stopped, exit the loop
        if (!isPolling) {
          return;
        }
        // Continuously sweep the subnet scanner to catch the host if it wakes up with a new DHCP IP address
        var scanPromise = (typeof startSubnetScanner === 'function')
          ? Promise.resolve(startSubnetScanner()).catch(function(e){
              console.warn('%c[index.js, autoWolDialog]', 'color: orange;', 'Subnet scan failed during WOL wait, continuing to poll:', e);
            })
          : Promise.resolve();
        // After the subnet scan completes, poll the server to check if the host is online
        scanPromise.then(function() {
          // In case the dialog was closed during the scan, exit the loop early
          if (!isPolling) {
            return;
          }
          // Poll the server to check if the host is online and handle the response
          host.pollServer(function(returnedHost) {
            // In case the dialog was closed while pollServer was running, exit the loop early
            if (!isPolling) {
              return;
            }
            // If the host is online, clean up the dialog and call the onSuccess callback
            if (returnedHost.online) {
              // Clean up the dialog and return to the previous view
              cleanupDialog();
              // Stop polling tasks and pending timeouts
              stopPollingTasks();
              // Call the onSuccess callback if provided to notify that the host is now online
              if (onSuccess) {
                onSuccess();
              }
              // Instantly update the UI to remove the offline styling
              updateHostStatusIndicator(returnedHost);
            } else {
              // Wait 1 second AFTER the previous poll finished before starting the next one.
              // This prevents rapid CPU spinning if the network drops temporarily and requests 
              // fail instantly, while still keeping the WOL check feeling responsive.
              pollTimeout = setTimeout(pollLoop, 1000);
            }
          });
        });
      };
      // Kick off the sequential polling loop
      pollLoop();
    }).catch(function(error) {
      // If the Wake-on-LAN request fails, set the hasFailed flag to true and stop polling tasks
      hasFailed = true;
      stopPollingTasks();
      var errorMessage = typeof error === 'string' ? error : (error && error.message ? error.message : 'Unknown error');
      var translatedError = replaceKnownWolErrorLabels(errorMessage);
      // Replace the dialog text with the error message and provide instructions to the user
      $('#autoWolDialogText').html(
        t('Failed to send Wake-on-LAN request to %1$s!', escapeHTML(host.hostname)) + '<br><br>' +
        t('Error: %1$s', translatedError)
      );
      // Change the button text to "Close" to indicate that the user can acknowledge the failure
      $('#cancelAutoWol').text(t('Close'));
    });
  };

  // Check if the dialog element does not support the showModal method
  if (!dialogElement[0].showModal) {
    // Register the dialog with dialogPolyfill to enable modal functionality for older browsers
    dialogPolyfill.registerDialog(dialogElement[0]);
  }

  // Show the dialog and push the view
  dialogOverlay.css('display', 'flex');
  dialogElement[0].showModal();
  isDialogOpen = true;
  Navigation.push(Views.AutoWolDialog);
  // Send wake request immediately after user has explicitly selected "Wake PC" menu option
  sendWakeRequest();
}

// Add the new NvHTTP Host object inside the host grid
function addHostToGrid(host, ismDNSDiscovered) {
  // Create the host container with the appropriate attributes for the host card
  var hostContainer = $('<div>', {
    id: 'host-container-' + host.serverUid,
    class: 'host-container mdl-card mdl-shadow--4dp',
    role: 'link',
    tabindex: 0,
    'aria-label': host.hostname
  });

  // Create the host cell to serve as a holder for the host box
  var hostCell = $('<div>', {
    id: 'host-' + host.serverUid,
    class: 'mdl-card__title mdl-card--expand'
  });

  // Create the host title wrapper to hold the host title text
  var hostTitle = $('<div>', {
    class: 'host-title mdl-card__title-text'
  });

  // Create the host text placeholder that will contain the host name
  var hostText = $('<span>', {
    class: 'host-text',
    text: host.hostname
  });

  // Create the host menu button with the appropriate attributes for the host menu
  var hostMenu = $('<div>', {
    id: 'hostMenuButton-' + host.serverUid,
    class: 'host-menu',
    role: 'button',
    tabindex: 0,
    'aria-label': host.hostname + ' menu'
  });

  // Create the host center icon to indicate the host's status (online/offline/unpaired)
  var hostStatusIndicator = $('<i>', {
    id: 'host-status-' + host.serverUid,
    class: 'material-icons host-center-icon'
  });

  // Append the host text to the host title wrapper
  hostTitle.append(hostText);

  // Keep short titles static and scroll only titles that are likely to overflow
  if (host.hostname.length <= 32) {
    hostText.addClass('disable-animation');
  } else {
    hostText.removeClass('disable-animation');
  }

  // Append the host title to the host cell
  hostCell.append(hostTitle);

  // Append the host cell to the host container
  hostContainer.append(hostCell);

  // Append the host menu button to the host container
  hostContainer.append(hostMenu);

  // Append the host status indicator to the host container
  hostContainer.append(hostStatusIndicator);

  // Set initial status
  updateHostStatusIndicator(host);

  // Attach the click event listener to the host container
  hostContainer.off('click').on('click', function() {
    // Prevent further clicks
    if (isClickPrevented) {
      return;
    }
    // Block subsequent clicks immediately
    isClickPrevented = true;
    // Select the host when the Click key is pressed
    hostChosen(host);
    // Reset the click flag after one second delay
    setTimeout(() => isClickPrevented = false, 1000);
  });

  // Attach the click event listener to the host menu button
  hostMenu.off('click').on('click', function(e) {
    // Prevent the click event from propagating to the host container
    e.stopPropagation();
    // Select the host menu button when the Click key is pressed
    hostMenuDialog(host);
  });

  // Append the host container to the host grid
  $('#host-grid').append(hostContainer);

  // Store the host object in the hosts array using its server UID as the key
  hosts[host.serverUid] = host;

  // Update the host's external IPv4 address if it was discovered via mDNS
  if (ismDNSDiscovered) {
    hosts[host.serverUid].updateExternalAddressIP4();
  }
}

// Function to correctly update and store the valid MAC address of the host in IndexedDB
function updateMacAddress(host) {
  getData('hosts', function(previousValue) {
    var dbHosts = previousValue.hosts != null ? previousValue.hosts : {};
    if (host.macAddress != '00:00:00:00:00:00') {
      if (dbHosts[host.serverUid] && dbHosts[host.serverUid].macAddress != host.macAddress) {
        console.log('%c[index.js, updateMacAddress]', 'color: green;', 'Updated MAC address for host ' + host.hostname + ' from ' + dbHosts[host.serverUid].macAddress + ' to ' + host.macAddress);
        if (hosts[host.serverUid]) {
          hosts[host.serverUid].macAddress = host.macAddress;
        }
        saveHosts();
      }
    }
  });
}

// Show the Host Menu dialog with host button options
function hostMenuDialog(host) {
  // Create an overlay for the dialog and append it to the body
  var dialogOverlay = $('<div>', {
    id: 'hostMenuDialogOverlay-' + host.serverUid,
    class: 'dialog-overlay'
  }).appendTo(document.body);

  // Create the dialog element and append it to the overlay
  var dialogElement = $('<dialog>', {
    id: 'hostMenuDialog-' + host.serverUid,
    class: 'mdl-dialog'
  }).appendTo(dialogOverlay);

  // Add the dialog title with the host's name
  $('<h3>', {
    id: 'hostMenuDialogTitle-' + host.serverUid,
    class: 'mdl-dialog__title',
    text: host.hostname
  }).appendTo(dialogElement);

  // Create a content section inside the dialog
  var dialogContent = $('<div>', {
    class: 'mdl-dialog__content'
  }).appendTo(dialogElement);

  // Function to clean up the Host Menu dialog and return to the previous view
  var cleanupDialog = function() {
    console.log('%c[index.js, hostMenuDialog]', 'color: green;', 'Closing app dialog and returning.');
    // Hide the overlay and close the dialog
    $(dialogOverlay).css('display', 'none');
    dialogElement[0].close();
    dialogOverlay.remove();
    isDialogOpen = false;
  };

  // Define the options for the menu with the corresponding attributes
  var dialogOptions = [
    {
      id: 'refreshApps-' + host.hostname,
      class: 'host-menu-button',
      'data-i18n': 'Refresh apps',
      text: t('Refresh apps'),
      disabled: !host.online,
      action: function() {
        // Refresh the list of apps for the target host
        snackbarLogLong('Refreshing the list of %1$s applications...', host.hostname);
        host.clearBoxArt();
        host.getAppListWithCacheFlush();
      }
    },
    {
      id: 'wakeHost-' + host.hostname,
      class: 'host-menu-button',
      'data-i18n': 'Wake PC',
      text: t('Wake PC'),
      disabled: host.online,
      action: function() {
        // Check if MAC is randomized
        if (isRandomMacAddress(host.macAddress)) {
          // Show warning dialog for randomized MAC addresses
          setTimeout(() => wakeOnLanWarningDialog(host), 100);
        } else {
          // Send a Wake-on-LAN request to the target host
          setTimeout(() => autoWolDialog(host, function() {}, function() {}), 100);
        }
      }
    },
    {
      id: 'deleteHost-' + host.hostname,
      class: 'host-menu-button',
      'data-i18n': 'Delete PC',
      text: t('Delete PC'),
      action: function() {
        // Remove the selected host from the list
        setTimeout(() => deleteHostDialog(host), 100);
      }
    },
    {
      id: 'viewDetails-' + host.hostname,
      class: 'host-menu-button',
      'data-i18n': 'View Details',
      text: t('View Details'),
      action: function() {
        // View details of the selected host
        setTimeout(() => hostDetailsDialog(host), 100);
      }
    },
  ];

  // Loop through each option to create a button in the dialog
  dialogOptions.forEach(function(menuOption) {
    var dialogOption = $('<button>', {
      type: 'button',
      id: menuOption.id,
      class: 'mdl-button mdl-js-button mdl-button--raised mdl-button--colored mdl-js-ripple-effect',
      text: menuOption.text,
      disabled: menuOption.disabled || false
    });
    // Close the dialog and trigger the action if the Option button is pressed
    dialogOption.off('click').click(function() {
      Navigation.pop();
      menuOption.action();
      // Clean up the dialog and return to the previous view
      cleanupDialog();
    });
    // Append the button to the dialog content
    dialogOption.appendTo(dialogContent);
  });

  // Create the actions section inside the dialog
  var dialogActions = $('<div>', {
    class: 'mdl-dialog__actions'
  }).appendTo(dialogElement);

  // Create and set up the Close button
  var closeDialogBtn = $('<button>', {
    type: 'button',
    id: 'closeHostMenu',
    class: 'mdl-button mdl-js-button mdl-button--raised mdl-button--colored mdl-js-ripple-effect',
    'data-i18n': 'Close',
    text: t('Close')
  });

  // Close the dialog if the Close button is pressed
  closeDialogBtn.off('click').click(function() {
    // Clean up the dialog and return to the previous view
    cleanupDialog();
    Navigation.pop();
  }).appendTo(dialogActions);

  // Check if the dialog element does not support the showModal method
  if (!dialogElement[0].showModal) {
    // Register the dialog with dialogPolyfill to enable modal functionality for older browsers
    dialogPolyfill.registerDialog(dialogElement[0]);
  }

  // Show the dialog and push the view
  $(dialogOverlay).css('display', 'flex');
  dialogElement[0].showModal();
  isDialogOpen = true;
  Navigation.push(Views.HostMenuDialog, host.hostname);
  setTimeout(() => Navigation.hover(), 100);
}

// Show a confirmation with the Delete Host dialog before removing the host object
function deleteHostDialog(host) {
  // Find the existing overlay and dialog elements
  var dialogOverlay = $('#deleteHostDialogOverlay');
  var dialogElement = $('#deleteHostDialog');

  // Update the dialog title and text dynamically
  $('#deleteHostDialogTitle').html(t('Delete Host'));
  $('#deleteHostDialogText').html(t('Are you sure you want to delete %1$s?', escapeHTML(host.hostname)));

  // Function to clean up the Delete Host dialog and return to the previous view
  var cleanupDialog = function() {
    console.log('%c[index.js, deleteHostDialog]', 'color: green;', 'Closing app dialog and returning.');
    // Hide the overlay and close the dialog
    dialogOverlay.css('display', 'none');
    dialogElement[0].close();
    isDialogOpen = false;
    Navigation.pop();
  };

  // Set up the Cancel button
  $('#cancelDeleteHost').off('click').on('click', function() {
    // Clean up the dialog and return to the previous view
    cleanupDialog();
  });

  // Set up the Continue button
  $('#continueDeleteHost').off('click').on('click', function() {
    // locally remove the hostname/ip from the saved `hosts` array.
    // NOTE: this does not make the host forget the pairing to us.
    // This means we can re-add the host, and will still be paired.
    console.log('%c[index.js, deleteHostDialog]', 'color: green;', 'Removing host from the grid and saving hosts list.');
    // Remove the host container from the grid
    $('#host-container-' + host.serverUid).remove();
    // Stop background polling for removed host
    endBackgroundPollingOfHost(host);
    // Remove the host from the hosts object
    delete hosts[host.serverUid];
    // Save the updated hosts
    saveHosts();
    // Remove the host from the preview app cache and update Smart Hub Preview
    delete _previewApps[host.serverUid];
    savePreviewApps();
    updatePreviewData();
    // If the host has been removed, show a toast message
    snackbarLog('%1$s has been deleted successfully.', host.hostname);
    // Clean up the dialog and return to the previous view
    cleanupDialog();
    // Reset the Hosts view navigation index to prevent possible out-of-bounds errors
    Views.Hosts.view.reset();
    // Return to the host list and push the Hosts view
    navigateToHostsView();
  });

  // Check if the dialog element does not support the showModal method
  if (!dialogElement[0].showModal) {
    // Register the dialog with dialogPolyfill to enable modal functionality for older browsers
    dialogPolyfill.registerDialog(dialogElement[0]);
  }

  // Show the dialog and push the view
  dialogOverlay.css('display', 'flex');
  dialogElement[0].showModal();
  isDialogOpen = true;
  Navigation.push(Views.DeleteHostDialog);
}

// Show a confirmation with the Delete Host dialog before removing all hosts objects
function deleteAllHostsDialog() {
  // If there are no hosts, show a toast message
  if (Object.keys(hosts).length === 0) {
    snackbarLog('No host exists.');
    return;
  } else {
    // Find the existing overlay and dialog elements
    var dialogOverlay = $('#deleteHostDialogOverlay');
    var dialogElement = $('#deleteHostDialog');

    // Update the dialog title and text dynamically
    $('#deleteHostDialogTitle').html(t('Delete All Hosts'));
    $('#deleteHostDialogText').html(t('Are you sure you want to delete all existing hosts?'));

    // Function to clean up the Delete Host dialog and return to the previous view
    var cleanupDialog = function() {
      console.log('%c[index.js, deleteAllHostsDialog]', 'color: green;', 'Closing app dialog and returning.');
      // Hide the overlay and close the dialog
      dialogOverlay.css('display', 'none');
      dialogElement[0].close();
      isDialogOpen = false;
      Navigation.pop();
    };

    // Set up the Cancel button
    $('#cancelDeleteHost').off('click').on('click', function() {
      // Clean up the dialog and return to the previous view
      cleanupDialog();
      // Restore the navigation focus state after closing the dialog
      Navigation.hover();
    });
  
    // Set up the Continue button
    $('#continueDeleteHost').off('click').on('click', function() {
      console.log('%c[index.js, deleteAllHostsDialog]', 'color: green;', 'Removing all hosts from the grid and saving hosts list.');
      // Stop background polling for all hosts before removing them
      stopPollingHosts();
      // Iterate through all hosts and remove them
      for (var serverUid in hosts) {
        if (hosts.hasOwnProperty(serverUid)) {
          var host = hosts[serverUid];
          // Remove the host container from the grid
          $('#host-container-' + host.serverUid).remove();
          // Remove the host from the hosts object
          delete hosts[host.serverUid];
          // Save the updated hosts (empty hosts object)
          saveHosts();
        }
      }
      // Clear the preview app cache and update Smart Hub Preview
      _previewApps = {};
      savePreviewApps();
      updatePreviewData();
      // If all hosts removed, show a toast message
      snackbarLog('All hosts have been deleted successfully.');
      // Clean up the dialog and return to the previous view
      cleanupDialog();
      // Reset the Hosts view navigation index to prevent possible out-of-bounds errors
      Views.Hosts.view.reset();
      // Restore the navigation focus state after closing the dialog
      Navigation.hover();
    });

    // Check if the dialog element does not support the showModal method
    if (!dialogElement[0].showModal) {
      // Register the dialog with dialogPolyfill to enable modal functionality for older browsers
      dialogPolyfill.registerDialog(dialogElement[0]);
    }

    // Show the dialog and push the view
    dialogOverlay.css('display', 'flex');
    dialogElement[0].showModal();
    isDialogOpen = true;
    Navigation.push(Views.DeleteHostDialog);
  }
}

// Show the Host Details dialog with host information details
function hostDetailsDialog(host) {
  // Create an overlay for the dialog and append it to the body
  var dialogOverlay = $('<div>', {
    id: 'hostDetailsDialogOverlay-' + host.serverUid,
    class: 'dialog-overlay'
  }).appendTo(document.body);

  // Create the dialog element and append it to the overlay
  var dialogElement = $('<dialog>', {
    id: 'hostDetailsDialog-' + host.serverUid,
    class: 'mdl-dialog'
  }).appendTo(dialogOverlay);

  // Add a dialog title named Host Details
  $('<h3>', {
    id: 'hostDetailsDialogTitle-' + host.serverUid,
    class: 'mdl-dialog__title',
    'data-i18n': 'Host Details',
    text: t('Host Details')
  }).appendTo(dialogElement);

  // Create a content section inside the dialog
  var dialogContent = $('<div>', {
    class: 'mdl-dialog__content'
  }).appendTo(dialogElement);

  // Function to clean up the Host Details dialog and return to the previous view
  var cleanupDialog = function() {
    console.log('%c[index.js, hostDetailsDialog]', 'color: green;', 'Closing app dialog and returning.');
    $(dialogOverlay).css('display', 'none');
    dialogElement[0].close();
    dialogOverlay.remove();
    isDialogOpen = false;
    Navigation.pop();
  };

  // Define the host details text with the appropriate information for the host
  $('<p>', {
    id: 'hostDetailsDialogText-' + host.serverUid,
    class: 'host-details-text',
    html: [
      t('Name: %1$s', escapeHTML(host.hostname)),
      t('State: %1$s', escapeHTML(host.online) ? t('ONLINE') : t('OFFLINE')),
      t('Active Address: %1$s', escapeHTML(host.address) && escapeHTML(host.externalPort) ? escapeHTML(host.address) + ':' + escapeHTML(host.externalPort) : t('NULL')),
      t('UUID: %1$s', escapeHTML(host.serverUid) ? escapeHTML(host.serverUid) : t('NULL')),
      t('Local Address: %1$s', escapeHTML(host.localAddress) && escapeHTML(host.externalPort) ? escapeHTML(host.localAddress) + ':' + escapeHTML(host.externalPort) : t('NULL')),
      t('MAC Address: %1$s', escapeHTML(host.macAddress) ? escapeHTML(host.macAddress) : t('NULL')),
      t('Pair State: %1$s', escapeHTML(host.paired) ? t('PAIRED') : t('UNPAIRED')),
      t('Running Game ID: %1$s', escapeHTML(host.currentGame)),
      t('HTTP Port: %1$s', escapeHTML(host.httpPort) ? escapeHTML(host.httpPort) : t('NULL')),
      t('HTTPS Port: %1$s', escapeHTML(host.httpsPort) ? escapeHTML(host.httpsPort) : t('NULL'))
    ].join('<br>')
  }).appendTo(dialogContent);

  // Create the actions section inside the dialog
  var dialogActions = $('<div>', {
    class: 'mdl-dialog__actions'
  }).appendTo(dialogElement);

  // Create and set up the Close button
  var closeDialogBtn = $('<button>', {
    type: 'button',
    id: 'closeHostDetails',
    class: 'mdl-button mdl-js-button mdl-button--raised mdl-button--colored mdl-js-ripple-effect',
    'data-i18n': 'Close',
    text: t('Close')
  });

  // Close the dialog if the Close button is pressed
  closeDialogBtn.off('click').click(function() {
    // Clean up the dialog and return to the previous view
    cleanupDialog();
  }).appendTo(dialogActions);

  // Check if the dialog element does not support the showModal method
  if (!dialogElement[0].showModal) {
    // Register the dialog with dialogPolyfill to enable modal functionality for older browsers
    dialogPolyfill.registerDialog(dialogElement[0]);
  }

  // Show the dialog and push the view
  $(dialogOverlay).css('display', 'flex');
  dialogElement[0].showModal();
  isDialogOpen = true;
  Navigation.push(Views.HostDetailsDialog);
  setTimeout(() => Navigation.hover(), 100);
}

// Show the Moonlight Support dialog
function appSupportDialog() {
  // Find the existing overlay and dialog elements
  var dialogOverlay = $('#appSupportDialogOverlay');
  var dialogElement = $('#appSupportDialog');

  // Set up the Close button
  $('#closeAppSupport').off('click').on('click', function() {
    console.log('%c[index.js, appSupportDialog]', 'color: green;', 'Closing app dialog and returning.');
    // Hide the overlay and close the dialog
    dialogOverlay.css('display', 'none');
    dialogElement[0].close();
    isDialogOpen = false;
    Navigation.pop();
    // Restore the navigation focus state after closing the dialog
    Navigation.hover();
  });

  // Check if the dialog element does not support the showModal method
  if (!dialogElement[0].showModal) {
    // Register the dialog with dialogPolyfill to enable modal functionality for older browsers
    dialogPolyfill.registerDialog(dialogElement[0]);
  }

  // Show the dialog and push the view
  dialogOverlay.css('display', 'flex');
  dialogElement[0].showModal();
  isDialogOpen = true;
  Navigation.push(Views.MoonlightSupportDialog);
}

// Handle layout elements when entering Settings view
function enterSettingsView() {
  console.log('%c[index.js, enterSettingsView]', 'color: green;', 'Entering Settings View...');
  $('#header-title').html(t('Settings'));
  $('#main-header').show();
  $('#goBackBtn').show();
  $('#restoreDefaultsBtn').show();
  $('#main-content').children().not('#listener, #loadingSpinner, #wasmSpinner').show();
  $('#header-logo').hide();
  $('#host-intro').hide();
  $('#host-grid').hide();
  $('#game-grid').hide();
  $('.nav-menu-parent').hide();
  $('#updateAppBtn').hide();
  $('#settingsBtn').hide();
  $('#supportBtn').hide();
  $('#quitRunningAppBtn').hide();
  $('#connection-warnings').css('display', 'none');
  $('#performance-stats').css('display', 'none');
  $('#main-content').removeClass('fullscreen');
  $('#listener').removeClass('fullscreen');

  stopPollingHosts();
  Navigation.start();
  // Register enterSettingsView to re-run every time the language changes
  if (window.i18n && typeof window.i18n.onRefresh === 'function') {
    window.i18n.onRefresh(enterSettingsView);
  }
}

// Show the Settings list view with the appropriate layout and navigation elements
function showSettings() {
  // Stop navigation before showing the loading screen
  Navigation.stop();

  // Hide the main header and content before showing a loading screen
  $('#main-header').children().hide();
  $('#main-header').css({'backgroundColor': 'transparent', 'boxShadow': 'none'});
  $('#host-intro, #host-grid, #game-grid').hide();

  // Show a spinner while the setting list loads
  $('#wasmSpinner').css('display', 'inline-block');
  $('#wasmSpinnerLogo').hide();
  $('#wasmSpinnerMessage').text(t('Loading Settings...'));

  setTimeout(() => {
    // Hide the spinner after successfully retrieving the setting list
    $('#wasmSpinner').hide();

    // Show the main header after the loading screen is complete
    $('#main-header').children().show();
    $('#main-header').css({'backgroundColor': 'transparent', 'boxShadow': 'none'});

    // Show the settings list section
    $('#settings-list').removeClass('hide-container');
    $('#settings-list').css('display', 'flex');
    $('#settings-list').show();

    // Navigate to the Settings view
    Navigation.push(Views.Settings);
    enterSettingsView();
  }, 500);
}

// Reset the settings view by clearing the selection and hiding the right pane
function resetSettingsView() {
  // Hide any settings options from the right pane
  document.querySelectorAll('.settings-options').forEach(function(settingsOption) {
    settingsOption.style.display = 'none';
  });

  // Remove the 'selected' class from any settings categories
  document.querySelectorAll('.settings-category').forEach(function(settingsCategory) {
    settingsCategory.classList.remove('selected');
  });
}

// Navigate to the provided settings view by pushing the target view and set the focus to the setting
function navigateSettingsView(view) {
  Navigation.pop();
  Navigation.push(view);
  setTimeout(() => Navigation.hover(), 250);
}

// Handle category selection, display appropriate options, and navigate to the provided settings pane
function handleSettingsView(category) {
  // Reset the current settings view before navigating to the next settings view
  resetSettingsView();

  // Show appropriate settings options in the target pane based on the selected settings category
  const targetPaneOptions = document.getElementById(category);
  const selectedCategory = document.querySelector(`.settings-category[data-category="${category}"]`);

  // Show the target pane options if the target pane exists
  if (targetPaneOptions) {
    // Show the pane view
    targetPaneOptions.style.display = 'block';
  } else {
    // Otherwise, exit early
    return;
  }

  // Add the 'selected' class to the clicked settings category
  if (selectedCategory) {
    // Mark the category as selected
    selectedCategory.classList.add('selected');
  } else {
    // Otherwise, exit early
    return;
  }

  // Navigate to the corresponding settings view
  switch (category) {
    case 'basicSettings': // Navigate to the BasicSettings view
      navigateSettingsView(Views.BasicSettings);
      break;
    case 'interfaceSettings': // Navigate to the InterfaceSettings view
      navigateSettingsView(Views.InterfaceSettings);
      break;
    case 'hostSettings': // Navigate to the HostSettings view
      navigateSettingsView(Views.HostSettings);
      break;
    case 'inputSettings': // Navigate to the InputSettings view
      navigateSettingsView(Views.InputSettings);
      break;
    case 'audioSettings': // Navigate to the AudioSettings view
      navigateSettingsView(Views.AudioSettings);
      break;
    case 'videoSettings': // Navigate to the VideoSettings view
      navigateSettingsView(Views.VideoSettings);
      break;
    case 'advancedSettings': // Navigate to the AdvancedSettings view
      navigateSettingsView(Views.AdvancedSettings);
      break;
    case 'aboutSettings': // Navigate to the AboutSettings view
      navigateSettingsView(Views.AboutSettings);
      break;
    default:
      break;
  }
}

// Show the Navigation Guide dialog
function navigationGuideDialog() {
  // Find the existing overlay and dialog elements
  var dialogOverlay = $('#navGuideDialogOverlay');
  var dialogElement = $('#navGuideDialog');

  // Function to clean up the Navigation Guide dialog and return to the previous view
  var cleanupDialog = function() {
    console.log('%c[index.js, navigationGuideDialog]', 'color: green;', 'Closing app dialog and returning.');
    // Hide the overlay and close the dialog
    dialogOverlay.css('display', 'none');
    dialogElement[0].close();
    isDialogOpen = false;
    Navigation.pop();
  };

  // Set up the Close button
  $('#closeNavGuide').off('click').on('click', function() {
    // Clean up the dialog and return to the previous view
    cleanupDialog();
    // Restore the navigation focus state after closing the dialog
    Navigation.hover();
  });

  // Check if the dialog element does not support the showModal method
  if (!dialogElement[0].showModal) {
    // Register the dialog with dialogPolyfill to enable modal functionality for older browsers
    dialogPolyfill.registerDialog(dialogElement[0]);
  }

  // Show the dialog and push the view
  dialogOverlay.css('display', 'flex');
  dialogElement[0].showModal();
  isDialogOpen = true;
  Navigation.push(Views.NavigationGuideDialog);
}

// Fetch the latest version and release notes from GitHub API
function fetchLatestRelease() {
  // Check if the REPO_OWNER and REPO_NAME are set to placeholders and apply fallback values
  const repoOwner = (REPO_OWNER === '__REPO_OWNER__') ? 'brightcraft' : REPO_OWNER;
  const repoName = (REPO_NAME === '__REPO_NAME__') ? 'moonlight-tizen' : REPO_NAME;

  // GitHub API endpoint to get the latest released version
  const apiUrl = `https://api.github.com/repos/${repoOwner}/${repoName}/releases/latest`;

  // Fetch the latest release data from the GitHub API
  return fetch(apiUrl).then(response => {
    if (!response.ok) {
      throw new Error('Network response failed: ' + response.statusText);
    }
    // Parse JSON response
    return response.json();
  }).then(data => {
    // Get the latest version and release notes from the released update
    let latestVersion = data.tag_name.startsWith('v') ? data.tag_name.slice(1) : data.tag_name;
    const releaseNotes = extractReleaseNotes(data.body) || t('• No relevant changes found.');
    return { latestVersion, releaseNotes };
  });
}

// Compare the current version with the latest version to determine if an update is available
function checkVersionUpdate(currentVersion, latestVersion) {
  // Return false if either version is missing or invalid
  if (!currentVersion || !latestVersion) {
    return false;
  }

  const currentVerParts = currentVersion.split('.').map(Number);
  const latestVerParts = latestVersion.split('.').map(Number);

  // Compare each part of the version numbers
  for (let i = 0; i < latestVerParts.length; i++) {
    if (latestVerParts[i] > currentVerParts[i]) {
      // If latest version has a higher number in any part, an update is available
      return true;
    } else if (latestVerParts[i] < currentVerParts[i]) {
      // If the current version has a higher number, no update is needed
      return false;
    }
  }
  // If all parts are equal, no update is available
  return false;
}

// Extract only the release notes section from the released update
function extractReleaseNotes(releaseNotes) {
  // Extract the "What's Changed" section and exclude everything after "Full Changelog"
  const match = releaseNotes.match(/## What's Changed:\r?\n\r?\n([\s\S]+?)(?:\r?\n\r?\n\*\*Full Changelog\*\*|$)/);
  // Return null if release notes section is not found or does not match expected format
  if (!match) {
    return null;
  }
  // Clean and format each release note line into a user-friendly bullet list
  return match[1].split('\n').map(line => {
	  let cleaned = line.trim();
	  // Remove contributor attribution and PR references
	  cleaned = cleaned.replace(/\s+by\s+@[^]+$/i, '');
	  // Convert list item to bullet point
	  cleaned = cleaned.replace(/^-\s*/, '• ');
	  // Add trailing period if missing
	  if (cleaned && !cleaned.endsWith('.')) {
	    cleaned += '.';
	  }
	  return cleaned;
  }).filter(line => line !== '').join('<br>');
}

// Format the update timestamp into a readable string as "dd/mm/yyyy hh:mm"
function formatUpdateTimestamp(ms) {
  var date = new Date(ms);
  var day = date.getDate().toString().padStart(2, '0');
  var month = (date.getMonth() + 1).toString().padStart(2, '0');
  var year = date.getFullYear();
  var hour = date.getHours().toString().padStart(2, '0');
  var minute = date.getMinutes().toString().padStart(2, '0');
  return `${day}/${month}/${year} ${hour}:${minute}`;
}

// Show the Update App button when a new update is found
function updateAppButton(latestVersion) {
  // Prevent adding duplicate buttons if one already exists
  if ($('#updateAppBtn').length > 0) {
    console.log('%c[index.js, updateAppButton]', 'color: green;', 'Update App button already exists. Skipping duplicate creation!');
    return;
  }

  // Create the button dynamically
  var updateAppBtn = $('<button>', {
    type: 'button',
    id: 'updateAppBtn',
    class: 'mdl-button mdl-js-button mdl-button--raised mdl-button--colored mdl-js-ripple-effect',
    'aria-label': 'Update App'
  });

  // Create the badge icon dynamically
  var updateAppBtnBadge = $('<div>', {
    class: 'navigation-button-icons material-icons mdl-badge mdl-badge--overlap',
    'data-badge': '1',
    text: 'update'
  });

  // Create the button text dynamically
  var updateAppBtnText = $('<span>', {
    id: 'updateAppBtnText',
    'data-i18n': 'New update v%1$s',
    'data-param': latestVersion,
    text: t('New update v%1$s', latestVersion)
  });

  // Create the button tooltip dynamically
  var updateAppBtnTooltip = $('<div>', {
    id: 'updateAppBtnTooltip',
    class: 'mdl-tooltip',
    'for': 'updateAppBtn',
    'data-i18n': 'Check what\'s new',
    text: t('Check what\'s new')
  });

  // Create the layout spacer dynamically
  var extraLayoutSpacer = $('<div>', {
    class: 'mdl-layout-spacer'
  });

  // Append elements inside the button
  updateAppBtn.append(updateAppBtnBadge, updateAppBtnText);

  // Insert elements after the existing layout spacer
  $('.mdl-layout-spacer').after(updateAppBtn, updateAppBtnTooltip, extraLayoutSpacer);

  // Upgrade newly added elements for MDL styling
  componentHandler.upgradeElement(updateAppBtn[0]);
  componentHandler.upgradeElement(updateAppBtnTooltip[0]);
  componentHandler.upgradeDom();

  // Smoothly fade-in the button after inserting
  setTimeout(() => {
    updateAppBtn.css({
      opacity: 1,
      transform: 'translateY(0)'
    });
  }, 1200);

  // Attach the click event listener to the Update App button
  updateAppBtn.off('click').on('click', function() {
    console.log('%c[index.js, updateAppButton]', 'color: green;', 'Checking for new update release notes...');
    // Fetch the latest release data from the GitHub API
    fetchLatestRelease().then(({ latestVersion, releaseNotes }) => {
      setTimeout(() => {
        // Check if a new version update is available
        if (checkVersionUpdate(appInfo.version, latestVersion)) {
          // Show the Update Moonlight dialog with new version and release notes to inform user to update the app
          updateAppDialog(latestVersion, releaseNotes);
        }
      }, 500);
    }).catch(error => {
      console.error('%c[index.js, updateAppButton]', 'color: red;', 'Error: Failed to fetch the release data!', error);
      snackbarLogLong('Unable to check update release notes at this time. Please try again later!');
    });
  });
}

// Show the Update Moonlight dialog
function updateAppDialog(latestVersion, releaseNotes) {
  // Find the existing overlay and dialog elements
  var dialogOverlay = $('#updateAppDialogOverlay');
  var dialogElement = $('#updateAppDialog');

  // Update the dialog text dynamically
  $('#updateAppDialogText').html(
    t('Version %1$s is now available! Update manually to enjoy new features and improvements.<br><br>', latestVersion) + 
    t('<strong>What\'s Changed:</strong><br>%1$s', releaseNotes)
  );

  // Function to clean up the Update Moonlight dialog and return to the previous view
  var cleanupDialog = function() {
    console.log('%c[index.js, updateAppDialog]', 'color: green;', 'Closing app dialog and returning.');
    // Hide the overlay and close the dialog
    dialogOverlay.css('display', 'none');
    dialogElement[0].close();
    isDialogOpen = false;
    Navigation.pop();
  };

  // Set up the Close button
  $('#closeUpdateApp').off('click').on('click', function() {
    // Clean up the dialog and return to the previous view
    cleanupDialog();
    // Restore the navigation focus state after closing the dialog
    Navigation.hover();
  });

  // Check if the dialog element does not support the showModal method
  if (!dialogElement[0].showModal) {
    // Register the dialog with dialogPolyfill to enable modal functionality for older browsers
    dialogPolyfill.registerDialog(dialogElement[0]);
  }

  // Show the dialog and push the view
  dialogOverlay.css('display', 'flex');
  dialogElement[0].showModal();
  isDialogOpen = true;
  Navigation.push(Views.UpdateMoonlightDialog);
}

// Check for updates when the Check for Updates button is pressed
function checkForAppUpdates() {
  console.log('%c[index.js, checkForAppUpdates]', 'color: green;', 'Checking for new application updates...');
  snackbarLog('Checking for available Moonlight updates...');
  // Fetch the latest release data from the GitHub API
  fetchLatestRelease().then(({ latestVersion, releaseNotes }) => {
    setTimeout(() => {
      // Check if a new version update is available
      if (checkVersionUpdate(appInfo.version, latestVersion)) {
        // Show the Update Moonlight dialog with new version and release notes to inform user to update the app
        updateAppDialog(latestVersion, releaseNotes);
        // Create and display the Update App button so they can access it later if they close the dialog
        updateAppButton(latestVersion);
      } else {
        // Otherwise, show a snackbar message to inform the user that the app is already up to date
        snackbarLogLong('Your app is already up to date! You\'re on the latest version.');
      }
    }, 1500);
  }).catch(error => {
    console.error('%c[index.js, checkForAppUpdates]', 'color: red;', 'Error: Failed to fetch the release data!', error);
    snackbarLogLong('Unable to check for updates right now. Please try again later!');
  });
}

// Automatically perform a scheduled app update check at startup if the interval condition is met and notify the user
function checkForAppUpdatesAtStartup() {
  // Fetch the current timestamp and stored version info
  getData(UPDATE_TIMESTAMP, function(tResult) {
    var lastChecked = tResult[UPDATE_TIMESTAMP];
    var currentTime = Date.now();
    // Log the last auto-check timestamp if it exists
    if (lastChecked) {
      console.log('%c[index.js, checkForAppUpdatesAtStartup]', 'color: green;', `Last auto-check performed: ${formatUpdateTimestamp(lastChecked)}`);
    }
    // Check if enough time has passed since the last update check
    if (!lastChecked || currentTime - lastChecked > UPDATE_INTERVAL) {
      console.log('%c[index.js, checkForAppUpdatesAtStartup]', 'color: green;', 'Performing auto-check for new application updates...');
      // Fetch the latest release data from the GitHub API
      fetchLatestRelease().then(({ latestVersion }) => {
        setTimeout(() => {
          // Check if a new version update is available
          if (checkVersionUpdate(appInfo.version, latestVersion)) {
            // Show a toast message with new version to inform user to update the app
            snackbarLogLong('Version %1$s is now available! Check out the latest features & improvements.', latestVersion);
            // Create and display the Update App button with tooltip and additional layout spacer
            updateAppButton(latestVersion);
          }
        }, 100);
        // Save the fetched version as the last known update version
        storeData(UPDATE_VERSION, latestVersion);
      }).catch(error => {
        console.error('%c[index.js, checkForAppUpdatesAtStartup]', 'color: red;', 'Error: Failed to fetch the release data!', error);
        snackbarLogLong('Cannot automatically check for updates at this time!');
      });
      // Save the current time as the last update check timestamp
      storeData(UPDATE_TIMESTAMP, currentTime);
      console.log('%c[index.js, checkForAppUpdatesAtStartup]', 'color: green;', `New auto-check timestamp stored: ${formatUpdateTimestamp(currentTime)}`);
    } else {
      var timeLeft = UPDATE_INTERVAL - (currentTime - lastChecked);
      var hoursLeft = Math.floor(timeLeft / (1000 * 60 * 60));
      var minutesLeft = Math.floor((timeLeft % (1000 * 60 * 60)) / (1000 * 60));
      console.log(
        '%c[index.js, checkForAppUpdatesAtStartup]', 'color: green;', 
        'Auto-update check skipped as the last one was within the past 24 hours. ' + 
        `Next auto-check will occur in ${hoursLeft} hour${hoursLeft !== 1 ? 's' : ''} and ${minutesLeft} minute${minutesLeft !== 1 ? 's' : ''}.`
      );
      // Still show the Update App button if a newer version was previously cached
      getData(UPDATE_VERSION, function(vResult) {
        var cachedVersion = vResult[UPDATE_VERSION];
        // Check if the cached version is newer than the current app version
        if (cachedVersion !== undefined && checkVersionUpdate(appInfo.version, cachedVersion)) {
          setTimeout(() => {
            // Show a toast message with cached version to inform user to update the app
            snackbarLogLong('Version %1$s is now available! Check out the latest features & improvements.', cachedVersion);
            // Create and display the cached Update App button with tooltip and additional layout spacer
            updateAppButton(cachedVersion);
          }, 100);
        }
      });
    }
  });
}

// Show a confirmation with the Restore Defaults dialog before restoring the default settings
function restoreDefaultsDialog() {
  // Find the existing overlay and dialog elements
  var dialogOverlay = $('#restoreDefaultsDialogOverlay');
  var dialogElement = $('#restoreDefaultsDialog');

  // Function to clean up the Restore Defaults dialog and return to the previous view
  var cleanupDialog = function() {
    console.log('%c[index.js, restoreDefaultsDialog]', 'color: green;', 'Closing app dialog and returning.');
    // Hide the overlay and close the dialog
    dialogOverlay.css('display', 'none');
    dialogElement[0].close();
    isDialogOpen = false;
    Navigation.pop();
  };

  // Set up the Cancel button
  $('#cancelRestoreDefaults').off('click').on('click', function() {
    // Clean up the dialog and return to the previous view
    cleanupDialog();
    // Restore the navigation focus state after closing the dialog
    Navigation.hover();
  });

  // Set up the Continue button
  $('#continueRestoreDefaults').off('click').on('click', function() {
    console.log('%c[index.js, restoreDefaultsDialog]', 'color: green;', 'Restoring the default settings values and requiring an application restart.');
    // Reset any settings to their default state and save the updated values
    restoreDefaultsSettingsValues();
    // If the settings have been reset to default, show a toast message
    snackbarLog('Settings have been restored to their default values.');
    // Clean up the dialog and return to the previous view
    cleanupDialog();
    // Restore the navigation focus state after closing the dialog
    Navigation.hover();
    // Show the required Restart Moonlight dialog and push the view
    setTimeout(() => requiredRestartAppDialog(), 2000);
  });

  // Check if the dialog element does not support the showModal method
  if (!dialogElement[0].showModal) {
    // Register the dialog with dialogPolyfill to enable modal functionality for older browsers
    dialogPolyfill.registerDialog(dialogElement[0]);
  }

  // Show the dialog and push the view
  dialogOverlay.css('display', 'flex');
  dialogElement[0].showModal();
  isDialogOpen = true;
  Navigation.push(Views.RestoreDefaultsDialog);
}

// Show the Warning dialog with a personalized title and message to inform the user of a warning or error
function warningDialog(title, message) {
  // Find the existing overlay and dialog elements
  var dialogOverlay = $('#warningDialogOverlay');
  var dialogElement = $('#warningDialog');

  // Update the dialog title and text dynamically
  $('#warningDialogTitle').html(t(title));
  $('#warningDialogText').html(t(message));

  // Ensure the Continue button is hidden for regular warning dialogs
  $('#continueWarning').hide();
  // Add single-button class for CSS styling when only Close button is visible
  dialogElement.addClass('single-button');

  // Function to clean up the Warning dialog and return to the previous view
  var cleanupDialog = function() {
    console.log('%c[index.js, warningDialog]', 'color: green;', 'Closing app dialog and returning.');
    // Hide the overlay and close the dialog
    dialogOverlay.css('display', 'none');
    dialogElement[0].close();
    isDialogOpen = false;
    Navigation.pop();
  };

  // Set up the Close button
  $('#closeWarning').off('click').on('click', function() {
    // Clean up the dialog and return to the previous view
    cleanupDialog();
    // Remove single-button class for CSS styling when Continue and Close buttons are visible
    dialogElement.removeClass('single-button');
    // Restore the navigation focus state after closing the dialog
    Navigation.hover();
  });

  // Check if the dialog element does not support the showModal method
  if (!dialogElement[0].showModal) {
    // Register the dialog with dialogPolyfill to enable modal functionality for older browsers
    dialogPolyfill.registerDialog(dialogElement[0]);
  }

  // Show the dialog and push the view
  dialogOverlay.css('display', 'flex');
  dialogElement[0].showModal();
  isDialogOpen = true;
  Navigation.push(Views.WarningDialog);
}

// Show a WoL warning dialog for randomized (locally administered) MAC addresses
function wakeOnLanWarningDialog(host) {
  // Find the existing overlay and dialog elements
  var dialogOverlay = $('#warningDialogOverlay');
  var dialogElement = $('#warningDialog');

  // Update the dialog title and text dynamically
  $('#warningDialogTitle').html(t('Wake-on-LAN Warning'));
  $('#warningDialogText').html(
    t('The MAC address of %1$s (%2$s) appears to be randomly generated.', escapeHTML(host.hostname), escapeHTML(host.macAddress)) + '<br><br>' +
    t('The Operating System may be using a random MAC address instead of the physical network card address.') + ' ' +
    t('Wake-on-LAN may be unable to wake up the machine since the MAC address does not match the one from the network card.')
  );

  // Dynamically swap buttons: show "Continue" and change "Close" to act as Cancel button
  $('#continueWarning').show();
  // Remove single-button class since both buttons are now visible
  dialogElement.removeClass('single-button');

  // Function to clean up the Wake-on-LAN Warning dialog and return to the previous view
  var cleanupDialog = function() {
    console.log('%c[index.js, wakeOnLanWarningDialog]', 'color: green;', 'Closing WoL warning dialog and returning.');
    // Hide the overlay and close the dialog
    dialogOverlay.css('display', 'none');
    dialogElement[0].close();
    isDialogOpen = false;
    Navigation.pop();
  };

  // Set up the Cancel button
  $('#closeWarning').off('click').on('click', function() {
    // Clean up the dialog and return to the previous view
    cleanupDialog();
    // Restore the default state for future non-WoL warnings
    $('#continueWarning').hide();
    // Restore the navigation focus state after closing the dialog
    Navigation.hover();
  });

  // Set up the Continue button
  $('#continueWarning').off('click').on('click', function() {
    console.log('%c[index.js, wakeOnLanWarningDialog]', 'color: green;', 'Since the user accepted the Wake-on-LAN warning, continue sending the WoL request to the ' + host.hostname);
    // Clean up the dialog and return to the previous view
    cleanupDialog();
    // Restore the default state for future non-WoL warnings
    $('#continueWarning').hide();
    // Restore the navigation focus state after closing the dialog
    Navigation.hover();
    // Proceed with sending the WoL packet despite randomized MAC
    setTimeout(() => autoWolDialog(host, function() {}, function() {}), 100);
  });

  // Check if the dialog element does not support the showModal method
  if (!dialogElement[0].showModal) {
    // Register the dialog with dialogPolyfill to enable modal functionality for older browsers
    dialogPolyfill.registerDialog(dialogElement[0]);
  }

  // Show the dialog and push the view
  dialogOverlay.css('display', 'flex');
  dialogElement[0].showModal();
  isDialogOpen = true;
  Navigation.push(Views.WarningDialog);
}

// Restart the application
function restartApplication() {
  var restartApplication = window.location;
  restartApplication.reload(true);
}

// Show the Restart Moonlight dialog to confirm whether the user wants to restart the application
function restartAppDialog() {
  // Find the existing overlay and dialog elements
  var dialogOverlay = $('#restartAppDialogOverlay');
  var dialogElement = $('#restartAppDialog');

  // Update the dialog text dynamically
  $('#restartAppDialogText').html(t('Are you sure you want to restart Moonlight?'));

  // Function to clean up the Restart Moonlight dialog and return to the previous view
  var cleanupDialog = function() {
    console.log('%c[index.js, restartAppDialog]', 'color: green;', 'Closing app dialog and returning.');
    // Hide the overlay and close the dialog
    dialogOverlay.css('display', 'none');
    dialogElement[0].close();
    isDialogOpen = false;
    Navigation.pop();
  };

  // Set up the Cancel button
  $('#cancelRestartApp').off('click').on('click', function() {
    // Clean up the dialog and return to the previous view
    cleanupDialog();
    // Restore the navigation focus state after closing the dialog
    Navigation.hover();
  });

  // Set up the Continue button
  $('#continueRestartApp').off('click').on('click', function() {
    // Clean up the dialog and return to the previous view
    cleanupDialog();
    // Restart the application after closing the dialog
    restartApplication();
  });

  // Check if the dialog element does not support the showModal method
  if (!dialogElement[0].showModal) {
    // Register the dialog with dialogPolyfill to enable modal functionality for older browsers
    dialogPolyfill.registerDialog(dialogElement[0]);
  }

  // Show the dialog and push the view
  dialogOverlay.css('display', 'flex');
  dialogElement[0].showModal();
  isDialogOpen = true;
  Navigation.push(Views.RestartMoonlightDialog);
}

// Show the required Restart Moonlight dialog to inform the user that a restart is required for changes to take effect
function requiredRestartAppDialog() {
  // Find the existing overlay and dialog elements
  var dialogOverlay = $('#restartAppDialogOverlay');
  var dialogElement = $('#restartAppDialog');

  // Update the dialog text dynamically
  $('#restartAppDialogText').html(
    t('In order for your changes to take effect, a restart of the application is required.<br><br>Would you like to proceed with the restart?')
  );

  // Function to clean up the required Restart Moonlight dialog and return to the previous view
  var cleanupDialog = function() {
    console.log('%c[index.js, requiredRestartAppDialog]', 'color: green;', 'Closing app dialog and returning.');
    // Hide the overlay and close the dialog
    dialogOverlay.css('display', 'none');
    dialogElement[0].close();
    isDialogOpen = false;
    Navigation.pop();
  };

  // Set up the Cancel button
  $('#cancelRestartApp').off('click').on('click', function() {
    // Clean up the dialog and return to the previous view
    cleanupDialog();
    // Restore the navigation focus state after closing the dialog
    Navigation.hover();
  });

  // Set up the Continue button
  $('#continueRestartApp').off('click').on('click', function() {
    // Clean up the dialog and return to the previous view
    cleanupDialog();
    // Restart the application after closing the dialog
    restartApplication();
  });

  // Check if the dialog element does not support the showModal method
  if (!dialogElement[0].showModal) {
    // Register the dialog with dialogPolyfill to enable modal functionality for older browsers
    dialogPolyfill.registerDialog(dialogElement[0]);
  }

  // Show the dialog and push the view
  dialogOverlay.css('display', 'flex');
  dialogElement[0].showModal();
  isDialogOpen = true;
  Navigation.push(Views.RestartMoonlightDialog);
}

// Exit the application
function exitApplication() {
  var exitApplication = tizen.application.getCurrentApplication();
  exitApplication.exit();
}

// Show the Exit Moonlight dialog to confirm whether the user wants to exit the application
function exitAppDialog() {
  // Find the existing overlay and dialog elements
  var dialogOverlay = $('#exitAppDialogOverlay');
  var dialogElement = $('#exitAppDialog');

  // Function to clean up the Exit Moonlight dialog and return to the previous view
  var cleanupDialog = function() {
    console.log('%c[index.js, exitAppDialog]', 'color: green;', 'Closing app dialog and returning.');
    // Hide the overlay and close the dialog
    dialogOverlay.css('display', 'none');
    dialogElement[0].close();
    isDialogOpen = false;
    Navigation.pop();
  };

  // Set up the Cancel button
  $('#cancelExitApp').off('click').on('click', function() {
    // Clean up the dialog and return to the previous view
    cleanupDialog();
    // Return to the host list and push the Hosts view
    navigateToHostsView();
  });

  // Set up the Continue button
  $('#continueExitApp').off('click').on('click', function() {
    // Clean up the dialog and return to the previous view
    cleanupDialog();
    // Exit the application after closing the dialog
    exitApplication();
  });

  // Check if the dialog element does not support the showModal method
  if (!dialogElement[0].showModal) {
    // Register the dialog with dialogPolyfill to enable modal functionality for older browsers
    dialogPolyfill.registerDialog(dialogElement[0]);
  }

  // Show the dialog and push the view
  dialogOverlay.css('display', 'flex');
  dialogElement[0].showModal();
  isDialogOpen = true;
  Navigation.push(Views.ExitMoonlightDialog);
}

// Puts the CSS style for current app on the app that's currently running
// and puts the CSS style for non-current app on the apps that aren't running
// this requires a hot-off-the-host `api`, and the appId we're going to stylize
// the function was made like this so that we can remove duplicated code, but
// not do N*N stylization of the box art, or make the code not flow very well
function stylizeBoxArts(freshApi, appsList) {
  // Check each app in the list and apply CSS styling based on whether it's currently running or not
  appsList.forEach(function(app) {
    var appBox = document.querySelector('#game-container-' + app.id);
    if (!appBox) {
      console.warn('%c[index.js, stylizeBoxArts]', 'color: orange;', 'Warning: No box art found for appId: ' + app.id);
      return;
    }
    // If the game is currently running, then apply CSS stylization
    if (freshApi.currentGame === app.id) {
      appBox.classList.add('current-game-active');
      appBox.title = app.title + t(' (Running)');
    } else {
      appBox.classList.remove('current-game-active');
      appBox.title = app.title;
    }
  });
}

// Sort the app titles in ascending or descending order
function sortTitles(list, sortOrder) {
  return list.sort((a, b) => {
    // Ascending order (A - Z)
    if (sortOrder === 'ASC') {
      return a.title.localeCompare(b.title, undefined, {
        numeric: true, sensitivity: 'base'
      });
    }

    // Descending order (Z - A)
    if (sortOrder === 'DESC') {
      return b.title.localeCompare(a.title, undefined, {
        numeric: true, sensitivity: 'base'
      });
    }

    return 0;
  });
}

// Handle layout elements when entering Apps view
function enterAppsView() {
  console.log('%c[index.js, enterAppsView]', 'color: green;', 'Entering Apps View...');
  $('#header-title').html(t('Apps'));
  $('#main-header').show();
  $('#goBackBtn').show();
  $('#quitRunningAppBtn').show();
  $('#main-content').children().not('#listener, #loadingSpinner, #wasmSpinner').show();
  $('#header-logo').hide();
  $('#host-intro').hide();
  $('#host-grid').hide();
  $('#settings-list').hide();
  $('.nav-menu-parent').hide();
  $('#updateAppBtn').hide();
  $('#settingsBtn').hide();
  $('#supportBtn').hide();
  $('#restoreDefaultsBtn').hide();
  $('#connection-warnings').css('display', 'none');
  $('#performance-stats').css('display', 'none');
  $('#main-content').removeClass('fullscreen');
  $('#listener').removeClass('fullscreen');
  $('#loadingSpinner').css('display', 'none');
  $('body').css('backgroundColor', 'var(--theme-background)');
  $('#wasm_module').css('display', 'none');

  isInGame = false;
  // We want to eventually poll on the app screen, but we can't now because,
  // it slows down box art loading and we don't update the UI live anyway.
  stopPollingHosts();
  Navigation.start();
  // Resume the gamepad polling of the UI that was stopped during the streaming session
  Controller.startWatching();
}

// Show the Apps grid view with the list of apps and games retrieved from the host
function showApps(host) {
  return new Promise((resolve, reject) => {
    // Safety checking should happen before attempting to show the app list
    if (!host || !host.paired) {
      console.error('%c[index.js, showApps]', 'color: red;', 'Error: Unable to initialize the host properly! Host object: ', host);
      reject('Unable to initialize the host properly');
      return;
    } else {
      console.log('%c[index.js, showApps]', 'color: green;', 'Current host object: \n', host, '\n' + host.toString()); // Logging both object (for console) and toString-ed object (for text logs)
    }

    // Stop navigation before showing the loading screen
    Navigation.stop();
    
    // Abort any ongoing subnet scan to prevent conflicts with the app list loading
    if (typeof window.abortSubnetScan === 'function') {
      window.abortSubnetScan();
    }

    // Hide the main header before showing a loading screen
    $('#main-header').children().hide();
    $('#main-header').css({'backgroundColor': 'transparent', 'boxShadow': 'none'});
    $('#host-intro, #host-grid, #settings-list').hide();

    // Show a spinner while the app list loads
    $('#wasmSpinner').css('display', 'inline-block');
    $('#wasmSpinnerLogo').hide();
    $('#wasmSpinnerMessage').text(t('Loading Apps...'));

    // Remove all game container elements from the game grid and from any other div elements
    $('#game-grid').empty();
    $('div.game-container').remove();

    setTimeout(() => {
      host.getAppList().then(function(appList) {
        // Hide the spinner after the host has successfully retrieved the app list
        $('#wasmSpinner').hide();

        // Show the main header after the loading screen is complete
        $('#main-header').children().show();
        $('#main-header').css({'backgroundColor': 'transparent', 'boxShadow': 'none'});

        // Show the game grid section
        $('#game-grid').show();

        // Handle an empty app list without attempting to create game cards
        if (appList.length == 0) {
          console.warn('%c[index.js, showApps]', 'color: orange;', 'Warning: Your app list is empty. Please add some apps to your list!');
          // Display the empty-list illustration in place of the game cards
          var emptyAppListImg = new Image();
          emptyAppListImg.src = 'static/res/applist_empty.svg';
          $('#game-grid').html(emptyAppListImg);
          snackbarLogLong('Your list is currently empty. Please add your favorite apps to the list.');
          // Navigate to the Apps view
          enterAppsView();
          resolve();
          return;
        }

        // Find the existing switch element
        const sortAppsListSwitch = document.getElementById('sortAppsListSwitch');
        // Defines the sort order based on the state of the switch
        const sortOrder = sortAppsListSwitch.checked ? 'DESC' : 'ASC';
        // If game grid is populated, sort the app list
        const sortedAppList = sortTitles(appList, sortOrder);

        // Preserve Smart Hub Preview metadata when preview support is available
        if (_isSmartHubSupported) {
          // Keep existing preview entries so their cached image paths can be reused
          var oldApps = (_previewApps[host.serverUid] && _previewApps[host.serverUid].apps) || [];

          // Rebuild this host's preview data using the current host details and sorted app list
          _previewApps[host.serverUid] = {
            hostname: host.hostname,
            address: host.address,
            // Create a fresh entry for each app while retaining its existing preview metadata
            apps: sortedAppList.map(function(app) {
              var oldApp = oldApps.find(function(a) {
                return a.id === app.id;
              });
              var newApp = {
                id: app.id, title: app.title
              };
              // Reuse cached preview metadata when the app already has an entry
              if (oldApp) {
                // Preserve the existing preview image URL if one has been saved
                if (oldApp.imageUri) {
                  newApp.imageUri = oldApp.imageUri;
                }
                // Preserve the existing local image path if one has been saved
                if (oldApp.txtPath) {
                  newApp.txtPath = oldApp.txtPath;
                }
              }
              return newApp;
            })
          };
        }

        // Pause background polling during box art downloads to prevent
        // the polling /serverinfo request from being queued behind 40+
        // concurrent image downloads, which would cause a 5-second timeout
        // and trigger cancelRequest, killing all in-flight downloads.
        endBackgroundPollingOfHost(host);

        // Collect the promises for all box art requests so their completion can be tracked
        var boxArtPromises = [];
        
        // Reset preview promises for this showApps invocation
        window.previewPromises = [];

        // Create a game card and load its box art for each app in the sorted list
        sortedAppList.forEach(function(app) {
          // Double clicking the button will cause multiple box arts to appear.
          // To mitigate this, we ensure that we don't add a duplicate box art.
          // This isn't perfect: there's lots of RTTs before the logic prevents anything.
          if ($('#game-container-' + app.id).length === 0) {
            // Create the game container with the appropriate attributes for the game card
            var gameContainer = $('<div>', {
              id: 'game-container-' + app.id,
              class: 'game-container mdl-card mdl-shadow--4dp',
              role: 'link',
              tabindex: 0,
              'aria-label': app.title
            });

            // Create the game cell to serve as a holder for the game box
            var gameCell = $('<div>', {
              id: 'game-' + app.id,
              class: 'mdl-card__title mdl-card--expand'
            });

            // Create the game title wrapper to hold the game title text
            var gameTitle = $('<div>', {
              class: 'game-title mdl-card__title-text'
            });

            // Create the game text placeholder that will contain the game name
            var gameText = $('<span>', {
              class: 'game-text',
              text: app.title
            });

            // Append the game text to the game title wrapper
            gameTitle.append(gameText);

            // Keep short titles static and scroll only titles that are likely to overflow
            if (app.title.length <= 28) {
              gameText.addClass('disable-animation');
            } else {
              gameText.removeClass('disable-animation');
            }

            // Append the game title to the game cell
            gameCell.append(gameTitle);

            // Append the game cell to the game container
            gameContainer.append(gameCell);

            // Attach the click event listener to the game container
            gameContainer.off('click');
            gameContainer.on('click', function() {
              // Prevent further clicks
              if (isClickPrevented) {
                return;
              }
              // Block subsequent clicks immediately
              isClickPrevented = true;
              // Start the game when the Click key is pressed
              startGame(host, app.id);
              // Reset the click flag after one second delay
              setTimeout(() => isClickPrevented = false, 1000);
            });

            // Append the game container to the game grid
            $('#game-grid').append(gameContainer);
          }

          // Load box art
          var boxArtPlaceholderImg = new Image();

          // Find the corresponding Smart Hub Preview entry for this app, if available
          var appEntry = (_isSmartHubSupported && _previewApps[host.serverUid]) ? _previewApps[host.serverUid].apps.find(function(a) {
            return a.id === app.id; 
          }) : null;

          // Wrap the box art request in a promise so completion can be tracked for all apps
          var boxArtPromise = new Promise(function(resolveBoxArt) {
            // Retrieve the app's box art, with Smart Hub Preview handling enabled when supported
            host.getBoxArt(app.id, _isSmartHubSupported).then(function(resolvedPromise) {
              // Display the retrieved box art using its resolved file or data URL
              boxArtPlaceholderImg.src = resolvedPromise;
              // The resolvedPromise is now the absolute file URI (or data URL if it failed to save).
              if (_isSmartHubSupported && _previewApps[host.serverUid] && appEntry) {
                // Resolve real TV IP because Smart Hub might block 127.0.0.1
                var tvIp = '127.0.0.1';
                try {
                  // Use the TV's actual IPv4 address for the local preview image URL when available
                  if (typeof webapis !== 'undefined' && webapis.network) {
                    tvIp = webapis.network.getIp();
                  }
                } catch(e) {
                  console.log('%c[index.js, showApps]', 'color: green;', 'Failed to get TV IP: ', e);
                }

                // Use deterministic filename so the local HTTP server route stays stable
                var filename = 'preview-' + app.id + '.jpg';
                var cacheBuster = '?v=' + Date.now();

                // Determine local path from resolvedPromise if it's a file URI
                if (resolvedPromise.startsWith('file://')) {
                  // Extract the local filesystem path from the resolved file URI
                  var localPngPath = resolvedPromise.replace('file://', '');
                  appEntry.txtPath = localPngPath;
                  appEntry.imageUri = 'http://' + tvIp + ':8888/' + filename + cacheBuster;
                  resolveBoxArt();
                } else {
                  try {
                    // Resolve the Tizen Documents directory to obtain the local preview image path
                    var documentsPath = tizen.filesystem.toURI('documents').replace('file://', '');
                    appEntry.txtPath = documentsPath + '/' + filename;
                    appEntry.imageUri = 'http://' + tvIp + ':8888/' + filename + cacheBuster;
                  } catch(err) {
                    // Fall back to the default Tizen Documents path if the directory URI cannot be resolved
                    appEntry.txtPath = '/opt/usr/home/owner/content/Documents/' + filename;
                    appEntry.imageUri = 'http://' + tvIp + ':8888/' + filename + cacheBuster;
                  }
                  resolveBoxArt();
                }

                // Early return to prevent the fallback synchronous resolveBoxArt from firing
                return;
              }
              resolveBoxArt();
            }, function(failedPromise) {
              console.error('%c[index.js, showApps]', 'color: red;', 'Error: Failed to retrieve box art for app ID: ' + app.id + '. Returned value was: ' + failedPromise + '. Host object: ', host, '\n' + host.toString()); // Logging both object (for console) and toString-ed object (for text logs)
              // Display an error placeholder when the app's box art cannot be retrieved
              boxArtPlaceholderImg.src = 'static/res/placeholder_error.svg';
              resolveBoxArt();
            });
          });

          // Fade in the box art once the image has loaded
          boxArtPlaceholderImg.onload = e => boxArtPlaceholderImg.classList.add('fade-in');
          $(gameContainer).append(boxArtPlaceholderImg);
          boxArtPromises.push(boxArtPromise);
        });

        // Check all game containers for the current running app and apply CSS styling accordingly
        stylizeBoxArts(host, sortedAppList);

        // Convert each box art promise into a promise that handles rejection, allowing the remaining tasks to finish
        var settledPromises = boxArtPromises.map(function(p) {
          return p.catch(function(e) {
            console.error('%c[index.js, showApps]', 'color: red;', 'Error: Box art promise rejected with error: ', e);
            return e;
          });
        });

        // Prefer the currently running app; otherwise, restore the last opened app for this host
        var appToSelect = (host.currentGame != 0) ? host.currentGame : localStorage.getItem('lastOpenedApp_' + host.serverUid);

        // Restore the selected app's position in the Apps view when the view is available
        if (appToSelect && window.Views && Views.Apps && Views.Apps.view) {
          var children = Views.Apps.view.func();
          // Find the game card matching the app ID so the Apps view can restore its selection
          for (var i = 0; i < children.length; i++) {
            // Match the view item by its game-container element ID
            if (children[i].id === 'game-container-' + appToSelect) {
              Views.Apps.view.index = i;
              break;
            }
          }
        }

        // Navigate to the Apps view
        enterAppsView();
        resolve();

        Promise.all(settledPromises).then(function() {
          // Resume background polling now that all box art downloads are complete
          beginBackgroundPollingOfHost(host);
          // Wait for all Smart Hub Preview JPEGs to finish encoding and saving to disk
          // before sending the updated data to the background service.
          var previewsDone = window.previewPromises || [];
          // Save and publish preview metadata only after all queued preview operations have completed
          Promise.all(previewsDone).then(function() {
            savePreviewApps();
            updatePreviewData();
          });
        });
      }, function(failedAppList) {
        // Hide the spinner if the host has failed to retrieve the app list
        $('#wasmSpinner').hide();

        // Show the main header after the loading screen is complete
        $('#main-header').children().show();
        $('#main-header').css({'backgroundColor': 'transparent', 'boxShadow': 'none'});

        console.error('%c[index.js, showApps]', 'color: red;', 'Error: Failed to get app list from ' + host.hostname + '. Host object: ', host, '\n' + host.toString()); // Logging both object (for console) and toString-ed object (for text logs)
        // Display an error illustration when the app list cannot be retrieved
        var errorAppListImg = new Image();
        errorAppListImg.src = 'static/res/applist_error.svg';
        $('#game-grid').html(errorAppListImg);
        snackbarLogLong('Unable to retrieve your list of apps at this time. Please refresh the list of apps or try again later!');

        // Navigate to the Apps view
        enterAppsView();
        reject(failedAppList);
      });
    }, 500);
  });
}

// Navigate to the Apps view after the apps list has fully loaded
function navigateToAppsView() {
  // Scroll to the current game row
  Navigation.hover();
  // Switch to Apps view
  if (!window.isDialogOpen) {
    Navigation.change(Views.Apps);
  }
}

// Show a confirmation with the Quit App dialog before stopping the running app
function quitAppDialog() {
  // If no game is running, show a toast message
  if (api.currentGame === 0) {
    snackbarLog('No app is currently running.');
    return;
  } else {
    api.getAppById(api.currentGame).then(function(currentGame) {
      // Find the existing overlay and dialog elements
      var dialogOverlay = $('#quitAppDialogOverlay');
      var dialogElement = $('#quitAppDialog');

      // Update the dialog text dynamically
      $('#quitAppDialogText').html(
        t('Are you sure you want to quit %1$s? All unsaved data will be lost.', escapeHTML(currentGame.title))
      );

      // Function to clean up the Quit App dialog and return to the previous view
      var cleanupDialog = function() {
        console.log('%c[index.js, quitAppDialog]', 'color: green;', 'Closing app dialog and returning.');
        // Hide the overlay and close the dialog
        dialogOverlay.css('display', 'none');
        dialogElement[0].close();
        isDialogOpen = false;
        Navigation.pop();
      };

      // Set up the Cancel button
      $('#cancelQuitApp').off('click').on('click', function() {
        // Clean up the dialog and return to the previous view
        cleanupDialog();
        // Restore the navigation focus state after closing the dialog
        Navigation.hover();
      });

      // Set up the Continue button
      $('#continueQuitApp').off('click').on('click', function() {
        // Clean up the dialog and return to the previous view
        cleanupDialog();
        // Stop the running game
        stopGame(api, function() {
          // Restore the navigation focus state after stopping the game
          setTimeout(() => Navigation.hover(), 3000);
        });
      });

      // Check if the dialog element does not support the showModal method
      if (!dialogElement[0].showModal) {
        // Register the dialog with dialogPolyfill to enable modal functionality for older browsers
        dialogPolyfill.registerDialog(dialogElement[0]);
      }

      // Show the dialog and push the view
      dialogOverlay.css('display', 'flex');
      dialogElement[0].showModal();
      isDialogOpen = true;
      Navigation.push(Views.QuitAppDialog);
    });
  }
}

// Handle layout elements when entering Stream view
function enterStreamView() {
  console.log('%c[index.js, enterStreamView]', 'color: green;', 'Entering Stream View...');
  // Add the video stream now
  $('#main-header').hide();
  $('#main-content').children().not('#listener, #loadingSpinner').hide();
  $('#main-content').addClass('fullscreen');
  $('#listener').addClass('fullscreen');
  $('#loadingSpinner').css('display', 'inline-block');

  isInGame = true;
  fullscreenWasmModule();
  handleOnScreenOverlays();
  Navigation.stop();
  // Stop the gamepad polling of the UI for the duration of the streaming session,
  // since the native input thread already covers the gamepads poll handling.
  Controller.stopWatching();
}

// Maximize the size of the Wasm module by scaling and resizing appropriately
function fullscreenWasmModule() {
  var streamWidth = $('#selectResolution').data('value').split(':')[0];
  var streamHeight = $('#selectResolution').data('value').split(':')[1];
  var screenWidth = window.innerWidth;
  var screenHeight = window.innerHeight;

  var xRatio = screenWidth / streamWidth;
  var yRatio = screenHeight / streamHeight;

  var zoom = Math.min(xRatio, yRatio);

  var module = $('#wasm_module')[0];
  module.width = zoom * streamWidth;
  module.height = zoom * streamHeight;
  module.style.marginTop = ((screenHeight - module.height) / 2) + 'px';
}

// Handle on-screen overlays when the streaming session starts
function handleOnScreenOverlays() {
  // Find the existing toggle switch elements
  const disableWarningsSwitch = document.getElementById('disableWarningsSwitch');
  const performanceStatsSwitch = document.getElementById('performanceStatsSwitch');

  // Check if the disable warnings switch is checked, then hide or show the connection warning messages
  disableWarningsSwitch.checked ? $('#connection-warnings').css('display', 'none') : $('#connection-warnings').css('display', 'inline-block');

  // Check if the performance stats switch is checked, then show or hide the performance statistics information
  performanceStatsSwitch.checked ? $('#performance-stats').css('display', 'inline-block') : $('#performance-stats').css('display', 'none');
}

// Send the Escape key using the keyboard event to the host
function sendEscapeKeyToHost() {
  Module.sendKeyboardEvent(0x80 << 8 | 0x1B, 0x03, 0); // Key down
  Module.sendKeyboardEvent(0x80 << 8 | 0x1B, 0x04, 0); // Key up
}

// Send a key combination to the host, pressing the keys in order and releasing them in reverse order
function sendKeyCombinationToHost(keyCodes) {
  var modifiers = 0;
  // Modifier flags of the modifier keys: Left Shift, Left Ctrl, Left Alt and Left Windows
  const modifierFlags = { 0xA0: 0x01, 0xA2: 0x02, 0xA4: 0x04, 0x5B: 0x08 };

  // Press the keys in order, sending the modifier flags for each key down event
  keyCodes.forEach(function(keyCode) {
    modifiers |= modifierFlags[keyCode] || 0;
    Module.sendKeyboardEvent(0x80 << 8 | keyCode, 0x03, modifiers); // Key down
  });

  // Release the keys in reverse order, sending the modifier flags for each key up event
  keyCodes.slice().reverse().forEach(function(keyCode) {
    modifiers &= ~(modifierFlags[keyCode] || 0);
    Module.sendKeyboardEvent(0x80 << 8 | keyCode, 0x04, modifiers); // Key up
  });
}

// Create a Stream Menu option that sends a key combination to the host
function sendKeysMenuOption(id, keysLabel, keyCodes) {
  return {
    id: id,
    text: t('Send %1$s', keysLabel),
    action: function() {
      // Send the key combination to the host when the menu option is selected
      sendKeyCombinationToHost(keyCodes);
    }
  };
}

// Stop a mouse movement event before it reaches the navigation and the streaming session
function stopMouseMovePropagation(e) {
  e.stopPropagation();
}

// Show the Stream Menu dialog over the streaming session
function streamMenuDialog() {
  // Create an overlay for the dialog and append it to the body
  var dialogOverlay = $('<div>', {
    id: 'streamMenuDialogOverlay',
    class: 'dialog-overlay'
  }).appendTo(document.body);

  // Create the dialog element and append it to the overlay
  var dialogElement = $('<dialog>', {
    id: 'streamMenuDialog',
    class: 'mdl-dialog'
  }).appendTo(dialogOverlay);

  // Add a dialog title named Stream Menu
  $('<h3>', {
    id: 'streamMenuDialogTitle',
    class: 'mdl-dialog__title',
    'data-i18n': 'Stream Menu',
    text: t('Stream Menu')
  }).appendTo(dialogElement);

  // Create a content section inside the dialog
  var dialogContent = $('<div>', {
    class: 'mdl-dialog__content'
  }).appendTo(dialogElement);

  // Define the options for the menu with the corresponding attributes
  var dialogOptions = [
    // Send the Windows key to the host that opens the Start menu or Start screen
    sendKeysMenuOption('streamMenuSendWin', 'WIN', [0x5B]),
    // Send the ALT + TAB key combination to the host that switches between open applications
    sendKeysMenuOption('streamMenuSendAltTab', 'ALT + TAB', [0xA4, 0x09]),
    // Send the ALT + F4 key combination to the host that closes the current window or application
    sendKeysMenuOption('streamMenuSendAltF4', 'ALT + F4', [0xA4, 0x73]),
    // Send the F11 key to the host that toggles full-screen mode
    sendKeysMenuOption('streamMenuSendF11', 'F11', [0x7A]),
    {
      id: 'streamMenuToggleStats',
      text: t('Toggle performance stats'),
      action: function() {
        // Toggle performance stats overlay
        Module.toggleStats();
      }
    },
    {
      id: 'streamMenuDisconnect',
      text: t('Disconnect'),
      action: function() {
        // Terminate the connection
        Module.stopStream();
      }
    },
  ];

  // Loop through each option to create a button in the dialog
  dialogOptions.forEach(function(menuOption) {
    var dialogOption = $('<button>', {
      type: 'button',
      id: menuOption.id,
      class: 'mdl-button mdl-js-button mdl-button--raised mdl-button--colored mdl-js-ripple-effect',
      text: menuOption.text
    });
    // Close the dialog and trigger the action if the Option button is pressed
    dialogOption.off('click').click(function() {
      // Clean up the dialog and return to the previous view
      closeStreamMenuDialog(true);
      menuOption.action();
    });
    // Append the button to the dialog content
    dialogOption.appendTo(dialogContent);
  });

  // Create the actions section inside the dialog
  var dialogActions = $('<div>', {
    class: 'mdl-dialog__actions'
  }).appendTo(dialogElement);

  // Create and set up the Close button
  var closeDialogBtn = $('<button>', {
    type: 'button',
    id: 'closeStreamMenu',
    class: 'mdl-button mdl-js-button mdl-button--raised mdl-button--colored mdl-js-ripple-effect',
    'data-i18n': 'Close',
    text: t('Close')
  });

  // Close the dialog if the Close button is pressed
  closeDialogBtn.off('click').click(function() {
    // Clean up the dialog and return to the previous view
    closeStreamMenuDialog(true);
  }).appendTo(dialogActions);

  // Check if the dialog element does not support the showModal method
  if (!dialogElement[0].showModal) {
    // Register the dialog with dialogPolyfill to enable modal functionality for older browsers
    dialogPolyfill.registerDialog(dialogElement[0]);
  }

  // Release the mouse while the dialog is open, otherwise the 'RETURN' key releases the mouse instead of closing the dialog
  if (document.pointerLockElement) {
    document.exitPointerLock();
  }
  // Ignore the mouse movement while the dialog is open, since releasing the mouse moves the pointer and removes the focus from the dialog
  window.addEventListener('mousemove', stopMouseMovePropagation, true);

  // Show the dialog, enable the navigation, and push the view
  $(dialogOverlay).css('display', 'flex');
  dialogElement[0].showModal();
  isDialogOpen = true;
  Navigation.start();
  Navigation.push(Views.StreamMenuDialog);
  setTimeout(() => Navigation.hover(), 100);
}

// Close the Stream Menu dialog if it is open, and optionally return the input to the streaming session
function closeStreamMenuDialog(returnToStream) {
  // Find the existing overlay and dialog elements
  var dialogOverlay = $('#streamMenuDialogOverlay');
  var dialogElement = $('#streamMenuDialog');

  // Check if the Stream Menu dialog is already open, and return if it is not
  if (dialogOverlay.length === 0) {
    return;
  }

  console.log('%c[index.js, closeStreamMenuDialog]', 'color: green;', 'Closing app dialog and returning.');
  Navigation.pop();
  Navigation.stop();
  // Remove the mouse movement event listener that was added when the dialog was opened
  window.removeEventListener('mousemove', stopMouseMovePropagation, true);
  // Hide the overlay and close the dialog
  dialogOverlay.css('display', 'none');
  dialogElement[0].close();
  dialogOverlay.remove();
  isDialogOpen = false;

  // Check if the user wants to return the input focus to the streaming session
  if (returnToStream) {
    // Move focus back to the streaming session, so the keys are sent to the host again
    var videoElement = document.getElementById('wasm_module');
    videoElement.focus();
    // Simulate mouse to lock the mouse again only if the lock was lost, since a locked mouse would send a click to the host
    if (document.pointerLockElement !== videoElement) {
      videoElement.dispatchEvent(new MouseEvent('mousedown', { view: window, bubbles: true, cancelable: true, clientX: 0, clientY: 0 }));
    }
  }
}

// Open or close the Stream Menu dialog while the video stream is displayed
function toggleStreamMenuDialog() {
  // Find the existing dialog overlay and video element
  var dialogOverlay = $('#streamMenuDialogOverlay');
  var videoElement = document.getElementById('wasm_module');

  // If the Stream Menu dialog is already open, close it
  if (dialogOverlay.length > 0) {
    closeStreamMenuDialog(true);
  } else if (!isDialogOpen && videoElement.style.display !== 'none') {
    // Otherwise, if the video stream is displayed and no other dialog is open, show the Stream Menu dialog
    streamMenuDialog();
  }
}

// Handle layout elements when leaving Stream view
function leaveStreamView() {
  console.log('%c[index.js, leaveStreamView]', 'color: green;', 'Leaving Stream View...');
  isInGame = false;

  // Close the Stream Menu if it is open
  closeStreamMenuDialog(false);

  // Release the audio scheduler of the Web Audio backend, which is a no-op for the EMSS backend
  stopAudioScheduler();

  // Remove the on-screen overlays
  $('#connection-warnings, #performance-stats').css('display', 'none');

  // Remove the video stream now
  $('#listener').removeClass('fullscreen');
  $('#loadingSpinner').css('display', 'none');
  $('#loadingSpinnerMessage').text('');
  $('body').css('backgroundColor', 'var(--theme-background)');
  $('#wasm_module').css('display', 'none');
}

// Start the given appID. If another game is running, offer to quit it. Otherwise, if the given app is already running, just resume it.
function startGame(host, appID) {
  if (!host || !host.paired) {
    console.error('%c[index.js, startGame]', 'color: red;', 'Error: Attempted to start a game, but the host was not initialized properly! Host object: ', host);
    return;
  }
  localStorage.setItem('lastOpenedApp_' + host.serverUid, appID);

  // Start the audio scheduler of the Web Audio backend while we are still running inside the
  // handler of the key press that started the stream, because the audio context of a device
  // with an autoplay policy can only be created from a user gesture
  if (isWebAudioBackendSelected()) {
    startAudioScheduler();
  }

  // Refresh the server info, because the user might have quit the game
  host.refreshServerInfo().then(function(ret) {
    host.getAppById(appID).then(function(appToStart) {
      if (host.currentGame != 0 && host.currentGame != appID) {
        host.getAppById(host.currentGame).then(function(currentApp) {
          // Find the existing overlay and dialog elements
          var dialogOverlay = $('#quitAppDialogOverlay');
          var dialogElement = $('#quitAppDialog');

          // Update the dialog text dynamically
          $('#quitAppDialogText').html(
            t('%1$s is already running. Would you like to quit it and start %2$s?', escapeHTML(currentApp.title), escapeHTML(appToStart.title))
          );

          // Function to clean up the Quit App dialog and return to the previous view
          var cleanupDialog = function() {
            console.log('%c[index.js, quitAppDialog]', 'color: green;', 'Closing app dialog and returning.');
            // Hide the overlay and close the dialog
            dialogOverlay.css('display', 'none');
            dialogElement[0].close();
            isDialogOpen = false;
            Navigation.pop();
          };

          // Set up the Cancel button
          $('#cancelQuitApp').off('click').on('click', function() {
            // Clean up the dialog and return to the previous view
            cleanupDialog();
          });

          // Set up the Continue button
          $('#continueQuitApp').off('click').on('click', function() {
            // Clean up the dialog and return to the previous view
            cleanupDialog();
            // Stop the current game, return to the Apps view, and start streaming with a new game
            stopGame(host, function() {
              // After stopping the game, navigate to the Apps view
              setTimeout(() => navigateToAppsView(), 1500);
              // Please, don't infinite loop with recursion
              setTimeout(() => startGame(host, appID), 3000);
            });
          });

          // Check if the dialog element does not support the showModal method
          if (!dialogElement[0].showModal) {
            // Register the dialog with dialogPolyfill to enable modal functionality for older browsers
            dialogPolyfill.registerDialog(dialogElement[0]);
          }

          // Show the dialog and push the view
          dialogOverlay.css('display', 'flex');
          dialogElement[0].showModal();
          isDialogOpen = true;
          Navigation.push(Views.QuitAppDialog);
          return;
        }, function(failedCurrentApp) {
          console.error('%c[index.js, startGame]', 'color: red;', 'Error: Failed to get the current running app from ' + host.hostname + '\n Returned error was: ' + failedCurrentApp + '!', '\n Host object: ' + '\n', host, '\n' + host.toString()); // Logging both object (for console) and toString-ed object (for text logs)
          return;
        });
        return;
      }

      // Retrieve all stream configuration options from the Settings view
      var streamWidth = $('#selectResolution').data('value').split(':')[0];
      var streamHeight = $('#selectResolution').data('value').split(':')[1];
      var frameRate = $('#selectFramerate').data('value').toString();
      var bitrate = parseFloat($('#bitrateSlider').val()) * 1000;
      var rikey = generateRemoteInputKey();
      var rikeyid = generateRemoteInputKeyId();
      var gamepadMask = getConnectedGamepadMask();
      const framePacing = $('#framePacingSwitch').parent().hasClass('is-checked') ? 1 : 0;
      const optimizeGames = $('#optimizeGamesSwitch').parent().hasClass('is-checked') ? 1 : 0;
      const swapMouseButtons = $('#swapMouseButtonsSwitch').parent().hasClass('is-checked') ? 1 : 0;
      const rumbleFeedback = $('#rumbleFeedbackSwitch').parent().hasClass('is-checked') ? 1 : 0;
      const mouseEmulation = $('#mouseEmulationSwitch').parent().hasClass('is-checked') ? 1 : 0;
      const flipABfaceButtons = $('#flipABfaceButtonsSwitch').parent().hasClass('is-checked') ? 1 : 0;
      const flipXYfaceButtons = $('#flipXYfaceButtonsSwitch').parent().hasClass('is-checked') ? 1 : 0;
      var audioBackend = $('#selectAudioBackend').data('value').toString();
      var audioConfig = $('#selectAudioConfig').data('value').toString();
      const audioSync = $('#audioSyncSwitch').parent().hasClass('is-checked') ? 1 : 0;
      const audioJitter = parseInt($('#jitterSlider').val());
      const playHostAudio = $('#playHostAudioSwitch').parent().hasClass('is-checked') ? 1 : 0;
      const decryptHostAudio = $('#decryptHostAudioSwitch').parent().hasClass('is-checked') ? 1 : 0;
      var videoCodec = $('#selectCodec').data('value').toString();
      const hdrMode = $('#hdrModeSwitch').parent().hasClass('is-checked') ? 1 : 0;
      const fullRange = $('#fullRangeSwitch').parent().hasClass('is-checked') ? 1 : 0;
      const gameMode = $('#gameModeSwitch').parent().hasClass('is-checked') ? 1 : 0;
      const disableWarnings = $('#disableWarningsSwitch').parent().hasClass('is-checked') ? 1 : 0;
      const performanceStats = $('#performanceStatsSwitch').parent().hasClass('is-checked') ? 1 : 0;

      console.log('%c[index.js, startGame]', 'color: green;', 'startRequest:' +
        '\n Host Address: ' + host.address + ':' + host.httpPort +
        '\n Video Resolution: ' + streamWidth + 'x' + streamHeight +
        '\n Video Frame Rate: ' + frameRate + ' FPS' +
        '\n Video Bitrate: ' + bitrate + ' Kbps' +
        '\n Video Frame Pacing: ' + framePacing +
        '\n Optimize Game Settings: ' + optimizeGames +
        '\n Swap Mouse Buttons: ' + swapMouseButtons +
        '\n Rumble Feedback: ' + rumbleFeedback + 
        '\n Mouse Emulation: ' + mouseEmulation + 
        '\n Flip A/B Face Buttons: ' + flipABfaceButtons + 
        '\n Flip X/Y Face Buttons: ' + flipXYfaceButtons + 
        '\n Audio Backend: ' + audioBackend + 
        '\n Audio Configuration: ' + audioConfig + 
        '\n Audio Synchronization: ' + audioSync + 
        '\n Audio Jitter Buffer: ' + audioJitter + ' ms' +
        '\n Play Host Audio: ' + playHostAudio + 
        '\n Decrypt Host Audio: ' + decryptHostAudio + 
        '\n Video Codec: ' + videoCodec + 
        '\n Video HDR: ' + hdrMode + 
        '\n Full Color Range: ' + fullRange + 
        '\n Game Mode: ' + gameMode + 
        '\n Disable Connection Warnings: ' + disableWarnings + 
        '\n Performance Statistics: ' + performanceStats
      );

      // Hide on-screen overlays until the streaming session begins
      $('#connection-warnings, #performance-stats').css('background', 'transparent').text('');

      // Shows a loading message to launch the application and start stream mode
      $('#loadingSpinnerMessage').text(t('Starting %1$s...', appToStart.title));
      enterStreamView();

      // Check if user wants to resume the already-running app
      if (host.currentGame == appID) {
        // If the app is already running, we can just resume it
        return host.resumeApp(
          streamWidth + 'x' + streamHeight + 'x' + frameRate, // Resolution and frame rate
          optimizeGames, // Optimize game settings (SOPS)
          rikey, rikeyid, // Remote input key and key ID
          hdrMode, // HDR video streaming
          playHostAudio, // Play audio on host and client device
          0x030002, // Surround channel mask << 16 | Surround channel count
          gamepadMask // Connect gamepad mask
        ).then(function(launchResult) {
          $xml = $($.parseXML(launchResult.toString()));
          $root = $xml.find('root');
          var status_code = $root.attr('status_code');
          var status_message = $root.attr('status_message');
          if (status_code != 200) {
            // Prepare the transition to leave the stream view and show the app list afterwards
            leaveStreamView();
            // Show a termination message for any unexpected error code
            setTimeout(() => {
              warningDialog(t('Connection Error'),
                t('Error %1$s: %2$s', status_code, status_message)
              );
            }, 1200);
            // Return to the app list and push the Apps view
            showApps(host).then(() => navigateToAppsView());
            return;
          }
          // Start stream request
          sendMessage('startRequest', [
            host.address, host.httpPort, streamWidth, streamHeight, frameRate, bitrate.toString(), rikey, rikeyid.toString(),
            host.appVersion, host.gfeVersion, $root.find('sessionUrl0').text().trim(), host.serverCodecModeSupport,
            framePacing, optimizeGames, swapMouseButtons, rumbleFeedback, mouseEmulation, flipABfaceButtons,
            flipXYfaceButtons, audioBackend, audioConfig, audioSync, audioJitter, playHostAudio, decryptHostAudio,
            videoCodec, hdrMode, fullRange, gameMode, disableWarnings, performanceStats
          ]);
        }, function(failedResumeApp) {
          console.error('%c[index.js, startGame]', 'color: red;', 'Error: Failed to resume app with id: ' + appID + '\n Returned error was: ' + failedResumeApp + '!');
          snackbarLog('Failed to resume %1$s', appToStart.title);
          // Return to the app list and push the Apps view
          showApps(host).then(() => navigateToAppsView());
          return;
        });
      }

      // If the user wants to launch the app, then we start launching it
      host.launchApp(
        appID, // App ID
        streamWidth + 'x' + streamHeight + 'x' + frameRate, // Resolution and frame rate
        optimizeGames, // Optimize game settings (SOPS)
        rikey, rikeyid, // Remote input key and key ID
        hdrMode, // HDR video streaming
        playHostAudio, // Play audio on host and client device
        0x030002, // Surround channel mask << 16 | Surround channel count
        gamepadMask // Connect gamepad mask
      ).then(function(launchResult) {
        $xml = $($.parseXML(launchResult.toString()));
        $root = $xml.find('root');
        var status_code = $root.attr('status_code');
        var status_message = $root.attr('status_message');
        if (status_code != 200) {
          if (status_code == 4294967295 && status_message == 'Invalid') {
            // Special case handling an audio capture error which GFE doesn't provide any useful status message
            status_code = 418;
            status_message = t('Audio capture device is missing. Please reinstall the audio drivers.');
          }
          // Prepare the transition to leave the stream view and show the app list afterwards
          leaveStreamView();
          // Show a termination message for any unexpected error code
          setTimeout(() => {
            warningDialog(t('Connection Error'),
              t('Error %1$s: %2$s', status_code, status_message)
            );
          }, 1200);
          // Return to the app list and push the Apps view
          showApps(host).then(() => navigateToAppsView());
          return;
        }
        // Start stream request
        sendMessage('startRequest', [
          host.address, host.httpPort, streamWidth, streamHeight, frameRate, bitrate.toString(), rikey, rikeyid.toString(),
          host.appVersion, host.gfeVersion, $root.find('sessionUrl0').text().trim(), host.serverCodecModeSupport,
          framePacing, optimizeGames, swapMouseButtons, rumbleFeedback, mouseEmulation, flipABfaceButtons,
          flipXYfaceButtons, audioBackend, audioConfig, audioSync, audioJitter, playHostAudio, decryptHostAudio,
          videoCodec, hdrMode, fullRange, gameMode, disableWarnings, performanceStats
        ]);
      }, function(failedLaunchApp) {
        console.error('%c[index.js, startGame]', 'color: red;', 'Error: Failed to launch app with id: ' + appID + '\n Returned error was: ' + failedLaunchApp + '!');
        snackbarLog('Failed to launch %1$s', appToStart.title);
        // Return to the app list and push the Apps view
        showApps(host).then(() => navigateToAppsView());
        return;
      });
    });
  }, function(failedRefreshInfo) {
    console.error('%c[index.js, startGame]', 'color: red;', 'Error: Failed to refresh server info! Returned error was: ' + failedRefreshInfo + ' and failed server was: ' + '\n', host, '\n' + host.toString()); // Logging both object (for console) and toString-ed object (for text logs)
  });
}

// Stop the running app title, refresh the server info, and then return to Apps grid
function stopGame(host, callbackFunction) {
  isInGame = false;

  if (!host.paired) {
    return;
  }

  host.refreshServerInfo().then(function(ret) {
    host.getAppById(host.currentGame).then(function(runningApp) {
      if (!runningApp) {
        snackbarLog('No app is currently running.');
        return;
      }
      var appTitle = runningApp.title;
      snackbarLog('Quitting %1$s...', appTitle);
      host.quitApp().then(function(ret2) {
        snackbarLog('Successfully quit %1$s', appTitle);
        host.refreshServerInfo().then(function(ret3) {
          // Refresh to show no app is currently running
          showApps(host).finally(() => {
            if (typeof(callbackFunction) === "function") callbackFunction();
          });
        }, function(failedRefreshInfo2) {
          console.error('%c[index.js, stopGame]', 'color: red;', 'Error: Failed to refresh server info! Returned error was: ' + failedRefreshInfo2 + '! Failed server was: ' + '\n', host, '\n' + host.toString()); // Logging both object (for console) and toString-ed object (for text logs)
        });
      }, function(failedQuitApp) {
        console.error('%c[index.js, stopGame]', 'color: red;', 'Error: Failed to quit app! Returned error was: ' + failedQuitApp + '!');
      });
    }, function(failedGetApp) {
      console.error('%c[index.js, stopGame]', 'color: red;', 'Error: Failed to get app ID! Returned error was: ' + failedGetApp + '!');
    });
  }, function(failedRefreshInfo) {
    console.error('%c[index.js, stopGame]', 'color: red;', 'Error: Failed to refresh server info! Returned error was: ' + failedRefreshInfo + '!');
  });
}

// Create an object store in the IndexedDB database if it doesn't already exist
// Based on example from https://hacks.mozilla.org/2012/02/storing-images-and-files-in-indexeddb/
function createObjectStore(dataBase) {
  if (!dataBase.objectStoreNames.contains(STORE_NAME)) {
    dataBase.createObjectStore(STORE_NAME);
  }
}

// Open the IndexedDB database and create an object store if it doesn't exist
function openIndexDB(callback) {
  if (db) {
    // Database already opened
    callback();
    return;
  }

  console.log('%c[index.js, openIndexDB]', 'color: green;', 'Opening IndexedDB...');
  if (navigator.storage && navigator.storage.persist) {
    navigator.storage.persisted().then(persistent => {
      if (persistent) {
        console.log('%c[index.js, openIndexDB]', 'color: green;', 'Storage will not be cleared except by explicit user action.');
      } else {
        console.log('%c[index.js, openIndexDB]', 'color: green;', 'Storage may be cleared by the UA under storage pressure.');
      }
    });
  } else {
    console.warn('%c[index.js, openIndexDB]', 'color: orange;', 'Warning: Persistent storage is not available!');
  }

  if (!indexedDB) {
    indexedDB = self.indexedDB || self.webkitIndexedDB || self.mozIndexedDB || self.OIndexedDB || self.msIndexedDB;
  }

  // Create/open database
  const request = indexedDB.open(DB_NAME, DB_VERSION);

  request.onerror = function(e) {
    console.error('%c[index.js, openIndexDB]', 'color: red;', 'Error: Cannot create or access the IndexedDB database: ', e);
  };

  request.onsuccess = function(e) {
    console.log('%c[index.js, openIndexDB]', 'color: green;', 'Successfully created or accessed the IndexedDB database: ', e);
    db = request.result;

    db.onerror = function(e) {
      console.error('%c[index.js, openIndexDB]', 'color: red;', 'Error: Failed to create or access the IndexedDB database: ', e);
    };

    // Interim solution to create an objectStore
    if (db.setVersion && db.version != DB_VERSION) {
      const setVersion = db.setVersion(DB_VERSION);
      setVersion.onsuccess = function() {
        createObjectStore(db);
        callback();
      };
    } else {
      callback();
    }
  };

  request.onupgradeneeded = function(e) {
    createObjectStore(e.target.result);
  };
}

// Call the callback function with the given key and value as an object
function callCb(key, value, callbackFunction) {
  let obj = {};
  obj[key] = value;
  callbackFunction(obj);
}

// Retrieve data from the IndexedDB database using the given key and call the callback function with the retrieved value
function getData(key, callbackFunction) {
  let cb = function() {
    try {
      // Open a transaction to the database
      const transaction = db.transaction(STORE_NAME, 'readonly');
      const readRequest = transaction.objectStore(STORE_NAME).get(key);
      // Retrieve the data that was stored
      readRequest.onsuccess = function(e) {
        console.log('%c[index.js, getData]', 'color: green;', 'Reading data from DB key: ' + key + ' with value: ' + readRequest.result);
        let value = null;
        if (readRequest.result) {
          value = JSON.parse(readRequest.result);
        }
        callCb(key, value, callbackFunction);
      };
      // Handle the error event for the transaction
      transaction.onerror = function(e) {
        console.error('%c[index.js, getData]', 'color: red;', 'Error: Unable to read data at the: ' + key + ' from IndexedDB: ' + e);
        callCb(key, value, callbackFunction);
      };
    } catch (err) {
      console.error('%c[index.js, getData]', 'color: red;', 'Error: Something went wrong while reading data at the key: ' + key + ' from IndexedDB: ' + err);
      callCb(key, value, callbackFunction);
    }
  };
  // If the database is already open, call the callback function. Otherwise, open the database first.
  if (db) {
    cb();
  } else {
    openIndexDB(cb);
  }
}

// Store data in the IndexedDB database using the given key and value, and call the callback function when done
function storeData(key, data, callbackFunction) {
  let cb = function() {
    try {
      // Open a transaction to the database
      const transaction = db.transaction(STORE_NAME, 'readwrite');
      // Put the text into the database
      const put = transaction.objectStore(STORE_NAME).put(JSON.stringify(data), key);
      // Handle the success and error events for the transaction
      transaction.oncomplete = function(e) {
        console.log('%c[index.js, storeData]', 'color: green;', 'Storing data at key: ' + key + ' with data: ' + JSON.stringify(data));
        if (callbackFunction) {
          callbackFunction();
        }
      };
      // Handle the error event for the transaction
      transaction.onerror = function(e) {
        console.error('%c[index.js, storeData]', 'color: red;', 'Error: Unable to store data in IndexedDB: ' + e);
      };
    } catch (err) {
      console.error('%c[index.js, storeData]', 'color: red;', 'Error: Something went wrong while storing data at the key: ' + key + ' from IndexedDB: ' + err);
    }
  };
  // If the database is already open, call the callback function. Otherwise, open the database first.
  if (db) {
    cb();
  } else {
    openIndexDB(cb);
  }
}

// Storing data takes the data as an object, and shoves it into JSON to store.
// Unfortunately, objects with function instances (classes) are stripped of their function instances
// when converted to a raw object, so we cannot forget to revive the object after we load it.
function saveHosts() {
  storeData('hosts', hosts, null);
}

// Save the preview apps data to IndexedDB for Smart Hub support
function savePreviewApps() {
  // Check if Smart Hub is supported before saving preview apps data
  if (!_isSmartHubSupported) {
    return;
  }
  storeData('previewApps', _previewApps, null);
}

// Save the selected video resolution value to IndexedDB
function saveResolution() {
  var chosenResolution = $(this).data('value');
  $('#selectResolution').text($(this).text()).attr('data-value', chosenResolution).data('value', chosenResolution);
  console.log('%c[index.js, saveResolution]', 'color: green;', 'Saving resolution value: ' + chosenResolution);
  storeData('resolution', chosenResolution, null);

  // Update the bitrate value based on the selected resolution
  $('#optimizeBitrateSwitch').prop('checked') ? optimizeBitratePresets() : standardBitratePresets();
  // Trigger warning check after changing video resolution
  warnResolutionFramerate();
}

// Save the selected video frame rate value to IndexedDB
function saveFramerate() {
  var chosenFramerate = $(this).data('value');
  $('#selectFramerate').text($(this).text()).attr('data-value', chosenFramerate).data('value', chosenFramerate);
  console.log('%c[index.js, saveFramerate]', 'color: green;', 'Saving frame rate value: ' + chosenFramerate);
  storeData('frameRate', chosenFramerate, null);

  // Update the bitrate value based on the selected frame rate
  $('#optimizeBitrateSwitch').prop('checked') ? optimizeBitratePresets() : standardBitratePresets();
  // Trigger warning check after changing video frame rate
  warnResolutionFramerate();
}

// Warn the user if the selected high video resolution and frame rate combination may cause issues
function warnResolutionFramerate() {
  var chosenResolutionWidth = $('#selectResolution').data('value').split(':')[0];
  var chosenResolutionHeight = $('#selectResolution').data('value').split(':')[1];
  var chosenFramerate = $('#selectFramerate').data('value');

  // Video resolution and frame rate warning
  if (!resFpsWarning && chosenResolutionWidth > '1920' && chosenResolutionHeight > '1080' && chosenFramerate > '60') {
    // Warn only if video resolution is greater than 1080p and frame rate is greater than 60 FPS
    snackbarLogLong('Warning: This resolution and frame rate may not perform well on lower-end devices or slower connections!');
    // Set flag for video resolution and frame rate warning
    resFpsWarning = true;
  } else if (resFpsWarning && (chosenResolutionWidth <= '1920' || chosenResolutionHeight <= '1080' || chosenFramerate <= '60')) {
    // Reset the flag for video resolution and frame rate warning if the condition goes back to normal (1080p and 60 FPS)
    resFpsWarning = false;
  }
}

// Save the selected video bitrate value to IndexedDB
function saveBitrate() {
  var chosenBitrate = $('#bitrateSlider').val();
  $('#selectBitrate').html(chosenBitrate + ' Mbps');
  console.log('%c[index.js, saveBitrate]', 'color: green;', 'Saving bitrate value: ' + chosenBitrate);
  storeData('bitrate', chosenBitrate, null);

  // Trigger warning check after changing video bitrate
  warnBitrate();
}

// Warn the user if the selected high video bitrate may cause issues
function warnBitrate() {
  var chosenBitrate = $('#bitrateSlider').val();

  // Video bitrate warning
  if (!bitrateWarning && chosenBitrate > 100) {
    // Warn only if video bitrate is greater than 100 Mbps
    snackbarLogLong('Warning: Higher bitrate may cause playback interruptions and performance issues, please try with caution!');
    // Set flag for video bitrate warning
    bitrateWarning = true;
  } else if (bitrateWarning && chosenBitrate <= 100) {
    // Reset the flag for video bitrate warning if the condition goes back to normal (100 Mbps)
    bitrateWarning = false;
  }
}

// Apply standard bitrate presets based on the selected resolution and frame rate
function standardBitratePresets() {
  console.log('%c[index.js, standardBitratePresets]', 'color: green;', 'Applying standard bitrate presets...');
  var res = $('#selectResolution').data('value');
  var frameRate = $('#selectFramerate').data('value').toString();

  // Set the bitrate based on the selected resolution and frame rate
  if (res === '854:480') { // 480p
    if (frameRate === '30') { // 30 FPS
      $('#bitrateSlider')[0].MaterialSlider.change('2');
    } else if (frameRate === '60') { // 60 FPS
      $('#bitrateSlider')[0].MaterialSlider.change('4');
    } else if (frameRate === '90') { // 90 FPS
      $('#bitrateSlider')[0].MaterialSlider.change('5');
    } else if (frameRate === '120') { // 120 FPS
      $('#bitrateSlider')[0].MaterialSlider.change('6');
    }
  } else if (res === '1280:720') { // 720p
    if (frameRate === '30') { // 30 FPS
      $('#bitrateSlider')[0].MaterialSlider.change('5');
    } else if (frameRate === '60') { // 60 FPS
      $('#bitrateSlider')[0].MaterialSlider.change('10');
    } else if (frameRate === '90') { // 90 FPS
      $('#bitrateSlider')[0].MaterialSlider.change('12');
    } else if (frameRate === '120') { // 120 FPS
      $('#bitrateSlider')[0].MaterialSlider.change('15');
    }
  } else if (res === '1920:1080') { // 1080p
    if (frameRate === '30') { // 30 FPS
      $('#bitrateSlider')[0].MaterialSlider.change('10');
    } else if (frameRate === '60') { // 60 FPS
      $('#bitrateSlider')[0].MaterialSlider.change('20');
    } else if (frameRate === '90') { // 90 FPS
      $('#bitrateSlider')[0].MaterialSlider.change('25');
    } else if (frameRate === '120') { // 120 FPS
      $('#bitrateSlider')[0].MaterialSlider.change('30');
    }
  } else if (res === '2560:1440') { // 1440p
    if (frameRate === '30') { // 30 FPS
      $('#bitrateSlider')[0].MaterialSlider.change('20');
    } else if (frameRate === '60') { // 60 FPS
      $('#bitrateSlider')[0].MaterialSlider.change('40');
    } else if (frameRate === '90') { // 90 FPS
      $('#bitrateSlider')[0].MaterialSlider.change('50');
    } else if (frameRate === '120') { // 120 FPS
      $('#bitrateSlider')[0].MaterialSlider.change('60');
    }
  } else if (res === '3840:2160') { // 2160p
    if (frameRate === '30') { // 30 FPS
      $('#bitrateSlider')[0].MaterialSlider.change('40');
    } else if (frameRate === '60') { // 60 FPS
      $('#bitrateSlider')[0].MaterialSlider.change('80');
    } else if (frameRate === '90') { // 90 FPS
      $('#bitrateSlider')[0].MaterialSlider.change('100');
    } else if (frameRate === '120') { // 120 FPS
      $('#bitrateSlider')[0].MaterialSlider.change('120');
    }
  } else {
    // Unrecognized option! In case someone screws with the JS to add custom resolutions.
    $('#bitrateSlider')[0].MaterialSlider.change('10');
  }

  // Update the bitrate value
  saveBitrate();
}

// Apply optimized bitrate presets based on the selected resolution, frame rate, codec efficiency, and HDR state
function optimizeBitratePresets() {
  console.log('%c[index.js, optimizeBitratePresets]', 'color: green;', 'Applying optimize bitrate presets...');
  var width = parseInt($('#selectResolution').data('value').split(':')[0]);
  var height = parseInt($('#selectResolution').data('value').split(':')[1]);
  var frameRate = $('#selectFramerate').data('value').toString();
  var videoCodec = $('#selectCodec').data('value').toString();
  var hdrMode = $('#hdrModeSwitch').parent().hasClass('is-checked') ? 1 : 0;

  // Multiplier to adjust bitrate based on codec efficiency
  // Sweet-spot formula reference: https://www.reddit.com/r/MoonlightStreaming/comments/1gg2cdy/sweet_spot_bitrate/
  var codecMultiplier = {
    "H264": 1.0,
    "HEVC": 0.6,
    "AV1": 0.4
  }[videoCodec];

  // Bitrate factor depends on HDR state
  var bitrateFactor = hdrMode ? 6630.5 : 8309;

  // Calculate optimized bitrate based on resolution, framerate, codec efficiency, and HDR state
  var baseBitrate = width * height * frameRate / bitrateFactor;
  var finalBitrate = Math.round(baseBitrate * codecMultiplier);

  // Apply the default bitrate value in case of invalid calculation
  if (finalBitrate <= 0) {
    finalBitrate = 10;
  }

  // Set the bitrate slider value based on the calculated optimized bitrate
  $('#bitrateSlider')[0].MaterialSlider.change(finalBitrate / 1000);

  // Update the bitrate value
  saveBitrate();
}

// Save the selected frame pacing value to IndexedDB
function saveFramePacing() {
  // MDL uses the `mouseup` trigger, so we give it some time to change the class name before checking the new state
  setTimeout(() => {
    const chosenFramePacing = $('#framePacingSwitch').parent().hasClass('is-checked');
    console.log('%c[index.js, saveFramePacing]', 'color: green;', 'Saving frame pacing state: ' + chosenFramePacing);
    storeData('framePacing', chosenFramePacing, null);
  }, 100);
}

// Save the selected language value to IndexedDB
function saveLanguagePreference() {
  var chosenLanguage = $(this).data('value') || 'auto';
  $('#selectLanguage').text($(this).text()).attr('data-value', chosenLanguage).data('value', chosenLanguage);
  console.log('%c[index.js, saveLanguagePreference]', 'color: green;', 'Saving language preference value: ' + chosenLanguage);
  // Apply the selected language preference to the i18n object if it is available
  if (window.i18n && typeof window.i18n.applyLanguagePreference === 'function') {
    window.i18n.applyLanguagePreference(chosenLanguage).catch((error) => {
      console.warn('%c[index.js, saveLanguagePreference]', 'color: orange;', 'Warning: failed to apply language: ' + error);
    });
  }
}

// Save the selected dark mode value to IndexedDB
function saveDarkMode() {
  // MDL uses the `mouseup` trigger, so we give it some time to change the class name before checking the new state
  setTimeout(() => {
    const chosenDarkMode = $('#darkModeSwitch').parent().hasClass('is-checked');
    console.log('%c[index.js, saveDarkMode]', 'color: green;', 'Saving dark mode state: ' + chosenDarkMode);
    storeData('darkMode', chosenDarkMode, null);
  }, 100);
}

// Save the selected host address field mode value to IndexedDB
function saveHostAddressFieldMode() {
  // MDL uses the `mouseup` trigger, so we give it some time to change the class name before checking the new state
  setTimeout(() => {
    const chosenHostAddressFieldMode = $('#hostAddressFieldModeSwitch').parent().hasClass('is-checked');
    console.log('%c[index.js, saveHostAddressFieldMode]', 'color: green;', 'Saving host address field mode state: ' + chosenHostAddressFieldMode);
    storeData('hostAddressFieldMode', chosenHostAddressFieldMode, null);
  }, 100);
}

// Save the selected sort apps list value to IndexedDB
function saveSortAppsList() {
  // MDL uses the `mouseup` trigger, so we give it some time to change the class name before checking the new state
  setTimeout(() => {
    const chosenSortAppsList = $('#sortAppsListSwitch').parent().hasClass('is-checked');
    console.log('%c[index.js, saveSortAppsList]', 'color: green;', 'Saving sort apps list state: ' + chosenSortAppsList);
    storeData('sortAppsList', chosenSortAppsList, null);

    // Flag to track if the preview apps data was updated
    var isPreviewAppsUpdated = false;
    // Instantly update the Smart Hub Preview to reflect the new sort order
    const sortOrder = chosenSortAppsList ? 'DESC' : 'ASC';
    // Sort the apps list for each server based on the selected sort order
    Object.keys(_previewApps).forEach(function(serverUid) {
      // Check if the server has preview apps data before attempting to sort
      if (_previewApps[serverUid] && _previewApps[serverUid].apps) {
        _previewApps[serverUid].apps = sortTitles(_previewApps[serverUid].apps, sortOrder);
        isPreviewAppsUpdated = true;
      }
    });
    // If the preview apps data was updated, save it to IndexedDB and update the Smart Hub Preview
    if (isPreviewAppsUpdated) {
      savePreviewApps();
      updatePreviewData();
    }
  }, 100);
}

// Save the selected optimize games value to IndexedDB
function saveOptimizeGames() {
  // MDL uses the `mouseup` trigger, so we give it some time to change the class name before checking the new state
  setTimeout(() => {
    const chosenOptimizeGames = $('#optimizeGamesSwitch').parent().hasClass('is-checked');
    console.log('%c[index.js, saveOptimizeGames]', 'color: green;', 'Saving optimize games state: ' + chosenOptimizeGames);
    storeData('optimizeGames', chosenOptimizeGames, null);
  }, 100);
}

// Save the selected quit app after session value to IndexedDB
function saveQuitAppAfter() {
  // MDL uses the `mouseup` trigger, so we give it some time to change the class name before checking the new state
  setTimeout(() => {
    const chosenQuitAppAfter = $('#quitAppAfterSwitch').parent().hasClass('is-checked');
    console.log('%c[index.js, saveQuitAppAfter]', 'color: green;', 'Saving quit app after session state: ' + chosenQuitAppAfter);
    storeData('quitAppAfter', chosenQuitAppAfter, null);

    // Show a warning message when enabling quit app on host
    if (chosenQuitAppAfter) {
      snackbarLogLong('Warning: Enabling this setting may result in losing any unsaved progress when the running app is automatically closed!');
    }
  }, 100);
}

// Save the selected swap mouse buttons value to IndexedDB
function saveSwapMouseButtons() {
  // MDL uses the `mouseup` trigger, so we give it some time to change the class name before checking the new state
  setTimeout(() => {
    const chosenSwapMouseButtons = $('#swapMouseButtonsSwitch').parent().hasClass('is-checked');
    console.log('%c[index.js, saveSwapMouseButtons]', 'color: green;', 'Saving swap mouse buttons state: ' + chosenSwapMouseButtons);
    storeData('swapMouseButtons', chosenSwapMouseButtons, null);
  }, 100);
}

// Save the selected rumble feedback value to IndexedDB
function saveRumbleFeedback() {
  // MDL uses the `mouseup` trigger, so we give it some time to change the class name before checking the new state
  setTimeout(() => {
    const chosenRumbleFeedback = $('#rumbleFeedbackSwitch').parent().hasClass('is-checked');
    console.log('%c[index.js, saveRumbleFeedback]', 'color: green;', 'Saving rumble feedback state: ' + chosenRumbleFeedback);
    storeData('rumbleFeedback', chosenRumbleFeedback, null);
  }, 100);
}

// Save the selected mouse emulation value to IndexedDB
function saveMouseEmulation() {
  // MDL uses the `mouseup` trigger, so we give it some time to change the class name before checking the new state
  setTimeout(() => {
    const chosenMouseEmulation = $('#mouseEmulationSwitch').parent().hasClass('is-checked');
    console.log('%c[index.js, saveMouseEmulation]', 'color: green;', 'Saving mouse emulation state: ' + chosenMouseEmulation);
    storeData('mouseEmulation', chosenMouseEmulation, null);
  }, 100);
}

// Save the selected flip A/B face buttons value to IndexedDB
function saveFlipABfaceButtons() {
  // MDL uses the `mouseup` trigger, so we give it some time to change the class name before checking the new state
  setTimeout(() => {
    const chosenFlipABfaceButtons = $('#flipABfaceButtonsSwitch').parent().hasClass('is-checked');
    console.log('%c[index.js, saveFlipABfaceButtons]', 'color: green;', 'Saving flip A/B face buttons state: ' + chosenFlipABfaceButtons);
    storeData('flipABfaceButtons', chosenFlipABfaceButtons, null);
  }, 100);
}

// Save the selected flip X/Y face buttons value to IndexedDB
function saveFlipXYfaceButtons() {
  // MDL uses the `mouseup` trigger, so we give it some time to change the class name before checking the new state
  setTimeout(() => {
    const chosenFlipXYfaceButtons = $('#flipXYfaceButtonsSwitch').parent().hasClass('is-checked');
    console.log('%c[index.js, saveFlipXYfaceButtons]', 'color: green;', 'Saving flip X/Y face buttons state: ' + chosenFlipXYfaceButtons);
    storeData('flipXYfaceButtons', chosenFlipXYfaceButtons, null);
  }, 100);
}

// Save the selected audio backend value to IndexedDB
function saveAudioBackend() {
  var chosenAudioBackend = $(this).data('value');
  $('#selectAudioBackend').text($(this).text()).attr('data-value', chosenAudioBackend).data('value', chosenAudioBackend);
  console.log('%c[index.js, saveAudioBackend]', 'color: green;', 'Saving audio backend value: ' + chosenAudioBackend);
  storeData('audioBackend', chosenAudioBackend, null);

  // Show only the settings that apply to the selected audio backend
  updateAudioBackendSettings();
}

// The audio backends do not share their tuning settings, so only show the
// settings that the selected backend actually uses while streaming
function updateAudioBackendSettings() {
  // Check if the audio output is disabled in the audio backend setting
  if (isAudioOutputDisabled()) {
    // Neither setting applies when the audio stream is discarded
    $('#audioConfigOption').hide();
    $('#audioSyncOption').hide();
    $('#audioJitterOption').hide();
    $('#decryptHostAudioOption').hide();
  } else {
    // These two settings apply to all active backends, so show them normally
    $('#audioConfigOption').show();
    $('#decryptHostAudioOption').show();
    // Check which backend is selected and show the appropriate setting for that backend
    if (isWebAudioBackendSelected()) {
      // The Web Audio backend schedules the audio itself using the jitter buffer
      $('#audioSyncOption').hide();
      $('#audioJitterOption').show();
    } else {
      // The EMSS backend drops audio packets to stay in sync instead of buffering them
      $('#audioJitterOption').hide();
      $('#audioSyncOption').show();
    }
  }
}

// Check whether the Web Audio backend is the currently selected audio backend
function isWebAudioBackendSelected() {
  return $('#selectAudioBackend').data('value') === 'WebAudio';
}

// Check whether the audio output is disabled in the audio backend setting
function isAudioOutputDisabled() {
  return $('#selectAudioBackend').data('value') === 'Disabled';
}

// Save the selected audio configuration value to IndexedDB
function saveAudioConfig() {
  var chosenAudioConfig = $(this).data('value');
  $('#selectAudioConfig').text($(this).text()).attr('data-value', chosenAudioConfig).data('value', chosenAudioConfig);
  console.log('%c[index.js, saveAudioConfig]', 'color: green;', 'Saving audio config value: ' + chosenAudioConfig);
  storeData('audioConfig', chosenAudioConfig, null);

  // Trigger warning check after changing audio configuration
  warnAudioConfig();
}

// Warn the user if the selected high audio configuration may cause issues
function warnAudioConfig() {
  var chosenAudioConfig = $('#selectAudioConfig').data('value');

  // Audio configuration warning
  if (!audioWarning && (chosenAudioConfig === '71Surround' || chosenAudioConfig === '51Surround')) {
    // Warn only if audio configuration is selected to 5.1 or 7.1 Surround
    snackbarLogLong('Warning: Surround Sound (5.1/7.1) may not be supported by your TV and is not guaranteed to work due to platform limitations!');
    // Set flag for audio configuration warning
    audioWarning = true;
  } else if (audioWarning && (chosenAudioConfig === 'Stereo')) {
    // Reset the flag for audio configuration warning if the condition goes back to normal (Stereo)
    audioWarning = false;
  }
}

// Save the selected audio sync value to IndexedDB
function saveAudioSync() {
  // MDL uses the `mouseup` trigger, so we give it some time to change the class name before checking the new state
  setTimeout(() => {
    const chosenAudioSync = $('#audioSyncSwitch').parent().hasClass('is-checked');
    console.log('%c[index.js, saveAudioSync]', 'color: green;', 'Saving audio sync state: ' + chosenAudioSync);
    storeData('audioSync', chosenAudioSync, null);
  }, 100);
}

// Save the selected audio jitter buffer value to IndexedDB
function saveAudioJitter() {
  var chosenAudioJitter = $('#jitterSlider').val();
  $('#selectAudioJitter').html(chosenAudioJitter + ' ms');
  console.log('%c[index.js, saveAudioJitter]', 'color: green;', 'Saving audio jitter buffer: ' + chosenAudioJitter);
  storeData('audioJitter', chosenAudioJitter, null);
}

// Save the selected play host audio value to IndexedDB
function savePlayHostAudio() {
  // MDL uses the `mouseup` trigger, so we give it some time to change the class name before checking the new state
  setTimeout(() => {
    const chosenPlayHostAudio = $('#playHostAudioSwitch').parent().hasClass('is-checked');
    console.log('%c[index.js, savePlayHostAudio]', 'color: green;', 'Saving play host audio state: ' + chosenPlayHostAudio);
    storeData('playHostAudio', chosenPlayHostAudio, null);
  }, 100);
}

// Save the selected decrypt host audio value to IndexedDB
function saveDecryptHostAudio() {
  // MDL uses the `mouseup` trigger, so we give it some time to change the class name before checking the new state
  setTimeout(() => {
    const chosenDecryptHostAudio = $('#decryptHostAudioSwitch').parent().hasClass('is-checked');
    console.log('%c[index.js, saveDecryptHostAudio]', 'color: green;', 'Saving decrypt host audio state: ' + chosenDecryptHostAudio);
    storeData('decryptHostAudio', chosenDecryptHostAudio, null);

    // Warning when enabling decrypt host audio for non-Wolf/Punktfunk-style hosts
    if (chosenDecryptHostAudio) {
      // Show a warning message when enabling decrypt host audio
      snackbarLogLong('Warning: Enable this only for Wolf or Punktfunk-style hosts, and leave it disabled for Sunshine or GameStream hosts to avoid audio streaming issues!');
    }
  }, 100);
}

// Save the selected video codec value and handle HDR compatibility
function saveVideoCodec() {
  var chosenVideoCodec = $(this).data('value');
  const selectedH264Codec = $('#h264').data('value');
  const enabledHdrMode = $('#hdrModeSwitch').parent().hasClass('is-checked');

  // Check if HDR mode is enabled and prevent any incompatible HDR codec from being selected
  if (enabledHdrMode && chosenVideoCodec === selectedH264Codec) { // Selecting H.264 while HDR mode is enabled
    // H.264 does not support HDR profile, so stay on H.264 codec
    updateVideoCodec('#h264', selectedH264Codec);
    snackbarLog('HDR has been disabled due to unsupported H.264 codec.');
    // Turn off the HDR mode switch and save the state
    document.querySelector('#hdrModeBtn').MaterialSwitch.off();
    updateHdrMode();
  } else { // Selecting other video codecs while HDR mode is disabled
    // Continue to select the SDR profile of other video codecs
    updateVideoCodec(this, chosenVideoCodec);
  }
}

// Update the selected video codec value in IndexedDB
function updateVideoCodec(chosenCodecId, chosenCodecValue) {
  $('#selectCodec').text($(chosenCodecId).text()).attr('data-value', chosenCodecValue).data('value', chosenCodecValue);
  console.log('%c[index.js, updateVideoCodec]', 'color: green;', 'Saving video codec value: ' + chosenCodecValue);
  storeData('videoCodec', chosenCodecValue, null);

  // Update the bitrate value based on the selected codec
  if ($('#optimizeBitrateSwitch').prop('checked')) {
    optimizeBitratePresets();
  }
}

// Save the selected video HDR value and handle codec compatibility
function saveHdrMode() {
  setTimeout(() => {
    var selectedVideoCodec = $('#selectCodec').data('value');
    const chosenH264Codec = $('#h264').data('value');
    const chosenHevcCodec = $('#hevc').data('value');
    const chosenAv1Codec = $('#av1').data('value');

    // Handle HDR mode switch based on the selected codec
    if (selectedVideoCodec === chosenH264Codec) { // H.264
      // H.264 does not support HDR profile, so stay on H.264 codec
      snackbarLog('H.264 codec does not support the HDR profile.');
      // Turn off the HDR mode switch and save the state
      document.querySelector('#hdrModeBtn').MaterialSwitch.off();
      updateHdrMode();
    } else if (selectedVideoCodec === chosenHevcCodec) { // HEVC
      // Select the HDR profile of the HEVC codec (HEVC Main10)
      // Toggle the HDR mode switch and save the state
      updateHdrMode();
    } else if (selectedVideoCodec === chosenAv1Codec) { // AV1
      // Select the HDR profile of the AV1 codec (AV1 Main10)
      // Toggle the HDR mode switch and save the state
      updateHdrMode();
    } else { // Undefined
      // Unknown codec format does not support HDR profile
      snackbarLog('Selected codec does not support the HDR profile.');
      // Turn off the HDR mode switch and save the state
      document.querySelector('#hdrModeBtn').MaterialSwitch.off();
      updateHdrMode();
    }
  }, 100);
}

// Update the video HDR value in IndexedDB
function updateHdrMode() {
  // MDL uses the `mouseup` trigger, so we give it some time to change the class name before checking the new state
  setTimeout(() => {
    const chosenHdrMode = $('#hdrModeSwitch').parent().hasClass('is-checked');
    console.log('%c[index.js, updateHdrMode]', 'color: green;', 'Saving HDR mode state: ' + chosenHdrMode);
    storeData('hdrMode', chosenHdrMode, null);

    // Update the bitrate value based on the selected HDR state
    if ($('#optimizeBitrateSwitch').prop('checked')) {
      optimizeBitratePresets();
    }
  }, 100);
}

// Save the selected color range value to IndexedDB
function saveFullRange() {
  // MDL uses the `mouseup` trigger, so we give it some time to change the class name before checking the new state
  setTimeout(() => {
    const chosenFullRange = $('#fullRangeSwitch').parent().hasClass('is-checked');
    console.log('%c[index.js, saveFullRange]', 'color: green;', 'Saving full range state: ' + chosenFullRange);
    storeData('fullRange', chosenFullRange, null);
  }, 100);
}

// Save the selected game mode value to IndexedDB
function saveGameMode() {
  // MDL uses the `mouseup` trigger, so we give it some time to change the class name before checking the new state
  setTimeout(() => {
    const chosenGameMode = $('#gameModeSwitch').parent().hasClass('is-checked');
    console.log('%c[index.js, saveGameMode]', 'color: green;', 'Saving game mode state: ' + chosenGameMode);
    storeData('gameMode', chosenGameMode, null);

    // Check if the Tizen version is 9.0 or higher and the Game Mode is turned on
    if (parseFloat(platformVer) >= 9.0 && chosenGameMode) {
      // Show a warning dialog when turning on Game Mode on Tizen 9.0 or higher
      setTimeout(() => {
        warningDialog(t('Compatibility Warning'),
          t('Game Mode (Ultra Low Latency) is not compatible with Tizen %1$s due to platform changes introduced by Samsung.', platformVer) + 
          t('Enabling this option may result in video freezing on the first rendered frame, black screen, unstable performance, and other streaming issues.<br><br>') + 
          t('For more information about this incompatibility, including available workarounds and potential limitations, please refer to the <b>Known Issues &amp; Limitations</b> page on the Wiki.')
        );
      }, 250);
    } else if (parseFloat(platformVer) < 9.0 && !chosenGameMode) { // Check if the Tizen version is lower than 9.0 and the Game Mode is turned off
      // Show a warning message when turning off Game Mode on compatible Tizen versions
      snackbarLogLong('Warning: Disabling game mode may increase latency and affect your game streaming performance!');
    }
  }, 100);
}

// Save the selected unlock all FPS value to IndexedDB
function saveUnlockAllFps() {
  // MDL uses the `mouseup` trigger, so we give it some time to change the class name before checking the new state
  setTimeout(() => {
    const chosenUnlockAllFps = $('#unlockAllFpsSwitch').parent().hasClass('is-checked');
    console.log('%c[index.js, saveUnlockAllFps]', 'color: green;', 'Saving unlock all FPS state: ' + chosenUnlockAllFps);
    storeData('unlockAllFps', chosenUnlockAllFps, null);

    // Warning when enabling higher FPS options
    if (chosenUnlockAllFps) {
      // Show a warning message when enabling higher FPS options
      snackbarLogLong('Warning: Higher frame rates may not be fully supported by your TV and do not guarantee a smoother experience. Performance issues may occur due to platform limitations!');
    }
  }, 100);
}

// Handle the addition or removal of higher frame rate options based on the switch state
function handleUnlockAllFps() {
  var currentFps = $('#selectFramerate').data('value');
  const addFramerate = $('.videoFramerateMenu').find('li[data-value="60"]');

  // Check if the Unlock all FPS switch is checked
  if ($('#unlockAllFpsSwitch').prop('checked')) {
    console.log('%c[index.js, handleUnlockAllFps]', 'color: green;', 'Adding higher frame rate options...');
    // Check if any of the higher FPS options are absent to avoid duplicates
    if (!$('.videoFramerateMenu').find('li[data-value="90"], li[data-value="120"]').length) {
      // Insert all higher FPS options in correct order after the 60 FPS option
      addFramerate.after(`
        <li class="mdl-menu__item" data-value="90" data-i18n="90 FPS">90 FPS</li>
        <li class="mdl-menu__item" data-value="120" data-i18n="120 FPS">120 FPS</li>
      `);
      // Attach click listeners only to the newly added FPS options
      $('.videoFramerateMenu li[data-value="90"], li[data-value="120"]').on('click', saveFramerate);
    }
  } else {
    console.log('%c[index.js, handleUnlockAllFps]', 'color: green;', 'Removing higher frame rate options...');
    // If unchecked, remove the higher FPS options from the selection menu
    $('.videoFramerateMenu li[data-value="90"], li[data-value="120"]').remove();
    // After removal, if a higher FPS option remains selected, then reset it to the default option
    if (['90', '120'].includes(String(currentFps))) {
      $('#selectFramerate').text(t('60 FPS')).attr('data-value', '60').data('value', '60');
      console.log('%c[index.js, handleUnlockAllFps]', 'color: green;', 'Resetting frame rate value to 60 FPS');
      storeData('frameRate', '60', null);
      // Update the bitrate value based on the selected frame rate
      $('#optimizeBitrateSwitch').prop('checked') ? optimizeBitratePresets() : standardBitratePresets();
    }
  }
}

// Save the selected optimize bitrate value to IndexedDB
function saveOptimizeBitrate() {
  // MDL uses the `mouseup` trigger, so we give it some time to change the class name before checking the new state
  setTimeout(() => {
    const chosenOptimizeBitrate = $('#optimizeBitrateSwitch').parent().hasClass('is-checked');
    console.log('%c[index.js, saveOptimizeBitrate]', 'color: green;', 'Saving optimize bitrate state: ' + chosenOptimizeBitrate);
    storeData('optimizeBitrate', chosenOptimizeBitrate, null);

    // Update the bitrate value based on the selected preset mode
    chosenOptimizeBitrate ? optimizeBitratePresets() : standardBitratePresets();
  }, 100);
}

// Save the selected disable warnings value to IndexedDB
function saveDisableWarnings() {
  // MDL uses the `mouseup` trigger, so we give it some time to change the class name before checking the new state
  setTimeout(() => {
    const chosenDisableWarnings = $('#disableWarningsSwitch').parent().hasClass('is-checked');
    console.log('%c[index.js, saveDisableWarnings]', 'color: green;', 'Saving disable warnings state: ' + chosenDisableWarnings);
    storeData('disableWarnings', chosenDisableWarnings, null);
  }, 100);
}

// Save the selected performance stats value to IndexedDB
function savePerformanceStats() {
  // MDL uses the `mouseup` trigger, so we give it some time to change the class name before checking the new state
  setTimeout(() => {
    const chosenPerformanceStats = $('#performanceStatsSwitch').parent().hasClass('is-checked');
    console.log('%c[index.js, savePerformanceStats]', 'color: green;', 'Saving performance stats state: ' + chosenPerformanceStats);
    storeData('performanceStats', chosenPerformanceStats, null);
  }, 100);
}

// Reset all settings to their default state and save the value data
function restoreDefaultsSettingsValues() {
  const defaultResolution = '1280:720';
  $('#selectResolution').text(t('1280 x 720 (720p)')).attr('data-value', defaultResolution).data('value', defaultResolution);
  storeData('resolution', defaultResolution, null);

  const defaultFramerate = '60';
  $('#selectFramerate').text(t('60 FPS')).attr('data-value', defaultFramerate).data('value', defaultFramerate);
  storeData('frameRate', defaultFramerate, null);

  const defaultBitrate = '10';
  $('#selectBitrate').html(defaultBitrate + ' Mbps');
  $('#bitrateSlider')[0].MaterialSlider.change(defaultBitrate);
  storeData('bitrate', defaultBitrate, null);

  const defaultFramePacing = true;
  document.querySelector('#framePacingBtn').MaterialSwitch.on();
  storeData('framePacing', defaultFramePacing, null);

  const defaultLanguage = 'auto';
  $('#selectLanguage').text(t('Auto')).attr('data-value', defaultLanguage).data('value', defaultLanguage);
  // Apply the default language preference to the i18n object if it is available
  if (window.i18n && typeof window.i18n.applyLanguagePreference === 'function') {
    window.i18n.applyLanguagePreference(defaultLanguage);
  }

  const defaultDarkMode = false;
  document.querySelector('#darkModeBtn').MaterialSwitch.off();
  storeData('darkMode', defaultDarkMode, null);

  const defaultHostAddressFieldMode = false;
  document.querySelector('#hostAddressFieldModeBtn').MaterialSwitch.off();
  storeData('hostAddressFieldMode', defaultHostAddressFieldMode, null);

  const defaultSortAppsList = false;
  document.querySelector('#sortAppsListBtn').MaterialSwitch.off();
  storeData('sortAppsList', defaultSortAppsList, null);

  const defaultOptimizeGames = false;
  document.querySelector('#optimizeGamesBtn').MaterialSwitch.off();
  storeData('optimizeGames', defaultOptimizeGames, null);

  const defaultQuitAppAfter = false;
  document.querySelector('#quitAppAfterBtn').MaterialSwitch.off();
  storeData('quitAppAfter', defaultQuitAppAfter, null);

  const defaultSwapMouseButtons = false;
  document.querySelector('#swapMouseButtonsBtn').MaterialSwitch.off();
  storeData('swapMouseButtons', defaultSwapMouseButtons, null);

  const defaultRumbleFeedback = false;
  document.querySelector('#rumbleFeedbackBtn').MaterialSwitch.off();
  storeData('rumbleFeedback', defaultRumbleFeedback, null);

  const defaultMouseEmulation = false;
  document.querySelector('#mouseEmulationBtn').MaterialSwitch.off();
  storeData('mouseEmulation', defaultMouseEmulation, null);

  const defaultFlipABfaceButtons = false;
  document.querySelector('#flipABfaceButtonsBtn').MaterialSwitch.off();
  storeData('flipABfaceButtons', defaultFlipABfaceButtons, null);

  const defaultFlipXYfaceButtons = false;
  document.querySelector('#flipXYfaceButtonsBtn').MaterialSwitch.off();
  storeData('flipXYfaceButtons', defaultFlipXYfaceButtons, null);

  const defaultAudioBackend = 'EMSS';
  $('#selectAudioBackend').text(t('EMSS')).attr('data-value', defaultAudioBackend).data('value', defaultAudioBackend);
  storeData('audioBackend', defaultAudioBackend, null);

  const defaultAudioConfig = 'Stereo';
  $('#selectAudioConfig').text(t('Stereo')).attr('data-value', defaultAudioConfig).data('value', defaultAudioConfig);
  storeData('audioConfig', defaultAudioConfig, null);

  const defaultAudioSync = false;
  document.querySelector('#audioSyncBtn').MaterialSwitch.off();
  storeData('audioSync', defaultAudioSync, null);

  const defaultAudioJitter = '100';
  $('#selectAudioJitter').html(defaultAudioJitter + ' ms');
  $('#jitterSlider')[0].MaterialSlider.change(defaultAudioJitter);
  storeData('audioJitter', defaultAudioJitter, null);

  const defaultPlayHostAudio = false;
  document.querySelector('#playHostAudioBtn').MaterialSwitch.off();
  storeData('playHostAudio', defaultPlayHostAudio, null);

  const defaultDecryptHostAudio = false;
  document.querySelector('#decryptHostAudioBtn').MaterialSwitch.off();
  storeData('decryptHostAudio', defaultDecryptHostAudio, null);

  const defaultVideoCodec = 'H264';
  $('#selectCodec').text(t('H.264')).attr('data-value', defaultVideoCodec).data('value', defaultVideoCodec);
  storeData('videoCodec', defaultVideoCodec, null);

  // Reset default Video HDR based on TV capability
  if (isHdrCapable) {
    const defaultHdrMode = false;
    document.querySelector('#hdrModeBtn').MaterialSwitch.off();
    storeData('hdrMode', defaultHdrMode, null);
  } else {
    // Keep turned off and disabled for TVs that are not HDR compatible
  }

  const defaultFullRange = false;
  document.querySelector('#fullRangeBtn').MaterialSwitch.off();
  storeData('fullRange', defaultFullRange, null);

  // Reset default Game Mode based on Tizen platform version
  if (parseFloat(platformVer) >= 9.0) {
    // Turn off for Tizen 9.0 and newer to avoid compatibility issues
    const incompatibleGameMode = false;
    document.querySelector('#gameModeBtn').MaterialSwitch.off();
    storeData('gameMode', incompatibleGameMode, null);
  } else if (checkForceGMVariant || parseFloat(platformVer) === 5.5) {
    // Keep turned off and disabled for ForceGM variant and Tizen 5.5 due to lack of support
  } else {
    // Turn on for compatible Tizen versions (e.g., 6.0, 6.5, 7.0, 8.0)
    const defaultGameMode = true;
    document.querySelector('#gameModeBtn').MaterialSwitch.on();
    storeData('gameMode', defaultGameMode, null);
  }

  const defaultUnlockAllFps = false;
  document.querySelector('#unlockAllFpsBtn').MaterialSwitch.off();
  storeData('unlockAllFps', defaultUnlockAllFps, null);

  const defaultOptimizeBitrate = false;
  document.querySelector('#optimizeBitrateBtn').MaterialSwitch.off();
  storeData('optimizeBitrate', defaultOptimizeBitrate, null);

  const defaultDisableWarnings = false;
  document.querySelector('#disableWarningsBtn').MaterialSwitch.off();
  storeData('disableWarnings', defaultDisableWarnings, null);

  const defaultPerformanceStats = false;
  document.querySelector('#performanceStatsBtn').MaterialSwitch.off();
  storeData('performanceStats', defaultPerformanceStats, null);
}

// Initialize Samsung TV keys and register the remote controller buttons
function initSamsungKeys() {
  console.log('%c[index.js, initSamsungKeys]', 'color: green;', 'Initializing TV keys...');

  // For explanation on ordering, see: https://developer.samsung.com/smarttv/develop/guides/user-interaction/keyboardime.html
  var handler = {
    initRemoteController: true,
    buttonsToRegister: [
      'ColorF0Red',      // F1
      'ColorF1Green',    // F2
      'ColorF2Yellow',   // F3
      'ColorF3Blue',     // F4
      //'SmartHub',      // F5
      'Source',          // F6
      'ChannelList',     // F7
      //'VolumeMute',    // F8
      //'VolumeDown',    // F9
      //'VolumeUp',      // F10
      'ChannelDown',     // F11
      'ChannelUp',       // F12
      'MediaPlayPause',
      'MediaPlay',
      'MediaPause',
    ],
    onKeydownListener: remoteControllerHandler
  };

  console.log('%c[index.js, initSamsungKeys]', 'color: green;', 'Initializing TV platform...');
  platformOnLoad(handler);
}

// Check if the key event comes from the remote 'Play/Pause', 'Play' or 'Pause' key.
// The remote 'Pause' key shares keyCode 19 with the keyboard 'Pause Break' key,
// so it is told apart by its key name, which lets 'Pause Break' still be sent to the host
function isStreamMenuKey(e) {
  return e.keyCode === tvKey.KEY_PLAY_PAUSE || e.keyCode === tvKey.KEY_PLAY || (e.keyCode === tvKey.KEY_PAUSE && e.key === 'XF86AudioPause');
}

// Initialize special keys for handling remote control input during streaming sessions
function initSpecialKeys() {
  console.log('%c[index.js, initSpecialKeys]', 'color: green;', 'Initializing special TV input keys...');

  // Find the video element that displays the streaming session
  var videoElement = document.getElementById('wasm_module');

  // Listen for keydown events on the video element
  videoElement.addEventListener('keydown', function(e) {
    // For explanations on remote control keys, see: https://developer.samsung.com/smarttv/develop/tizen-net-tv/guides/user-interaction.html
    // Check if the 'RETURN' key was pressed during the streaming session
    if (e.key === 'XF86Back' && isInGame === true) {
      // Send the 'ESC' key to the host while streaming
      sendEscapeKeyToHost();
      // Simulate mouse to move focus back to the streaming session
      videoElement.dispatchEvent(new MouseEvent('mousedown', { view: window, bubbles: true, cancelable: true, clientX: 0, clientY: 0 }));
    }
  });

  // Listen for the 'Play/Pause', 'Play' or 'Pause' key before the streaming session does, so it is never sent to the host
  ['keydown', 'keyup'].forEach(function(eventType) {
    window.addEventListener(eventType, function(e) {
      // Check if the key event is one of the Stream Menu keys and if the streaming session is active
      if (isStreamMenuKey(e) && isInGame === true) {
        e.preventDefault();
        e.stopPropagation();
        // Only trigger the action on the keydown event and ignore repeated keydown events
        if (e.type === 'keydown' && !e.repeat) {
          // Open or close the Stream Menu dialog when the key is pressed
          toggleStreamMenuDialog();
        }
      }
    }, true);
  });
}

// Load system information and display them in the system information placeholder
function loadSystemInfo() {
  console.log('%c[index.js, loadSystemInfo]', 'color: green;', 'Loading system information...');
  const systemInfoPlaceholder = document.getElementById('systemInfoBtn');
  const isForceGMVariant = checkForceGMVariant(); // Check if the currently installed app is the ForceGM variant
  const buildVer = getBuildVersion(appInfo.version);

  // Get the system information from the TV
  if (systemInfoPlaceholder) {
    console.log('%c[index.js, loadSystemInfo]', 'color: green;', 'App Version: ' + appInfo.name + (isForceGMVariant ? '-ForceGM' : '') + ' v' + buildVer);
    console.log('%c[index.js, loadSystemInfo]', 'color: green;', 'Platform Version: Tizen ' + (platformVer ? platformVer : 'Unknown'));
    console.log('%c[index.js, loadSystemInfo]', 'color: green;', 'TV Model Series: ' + (modelSeries ? modelSeries : 'Unknown'));
    console.log('%c[index.js, loadSystemInfo]', 'color: green;', 'TV Model Name: ' + (modelName ? modelName : 'Unknown'));
    console.log('%c[index.js, loadSystemInfo]', 'color: green;', 'TV Model Group: ' + (modelGroup ? modelGroup : 'Unknown'));
    console.log('%c[index.js, loadSystemInfo]', 'color: green;', '4K Panel: ' + (is4kPanel ? 'Yes' : 'No'));
    console.log('%c[index.js, loadSystemInfo]', 'color: green;', '8K Panel: ' + (is8kPanel ? 'Yes' : 'No'));
    console.log('%c[index.js, loadSystemInfo]', 'color: green;', 'HDR Capable: ' + (isHdrCapable ? 'Yes' : 'No'));
    // Insert the system information into the placeholder
    systemInfoPlaceholder.innerText =
      t('App Version: %1$s v%2$s', appInfo.name + (isForceGMVariant ? '-ForceGM' : ''), buildVer) + '\n' +
      t('Platform Version: Tizen %1$s', platformVer ? platformVer : t('Unknown')) + '\n' +
      t('TV Model Series: %1$s', modelSeries ? modelSeries : t('Unknown')) + '\n' +
      t('TV Model Name: %1$s', modelName ? modelName : t('Unknown')) + '\n' +
      t('TV Model Group: %1$s', modelGroup ? modelGroup : t('Unknown'));
  } else {
    console.error('%c[index.js, loadSystemInfo]', 'color: red;', 'Error: Failed to load system information!');
    systemInfoPlaceholder.innerText = t('Failed to load system information!');
  }
}

// Load stored user data from IndexedDB and apply the saved preferences to the UI
function loadUserData() {
  console.log('%c[index.js, loadUserData]', 'color: green;', 'Loading stored user data...');
  openIndexDB(loadUserDataCb);
}

// Callback function to handle the loaded user data and apply preferences to the UI
function loadUserDataCb() {
  console.log('%c[index.js, loadUserDataCb]', 'color: green;', 'Load stored darkMode preferences.');
  getData('darkMode', function(previousValue) {
    if (previousValue.darkMode == null) {
      document.querySelector('#darkModeBtn').MaterialSwitch.off(); // Set the default state
    } else if (previousValue.darkMode == false) {
      document.querySelector('#darkModeBtn').MaterialSwitch.off();
    } else {
      document.querySelector('#darkModeBtn').MaterialSwitch.on();
    }
    // Handle the interface appearance based on switch state
    handleDarkMode();
  });

  console.log('%c[index.js, loadUserDataCb]', 'color: green;', 'Load stored resolution preferences.');
  getData('resolution', function(previousValue) {
    if (previousValue.resolution != null) {
      var resWidth = parseInt(previousValue.resolution.split(':')[0], 10);
      // Check if the stored resolution exceeds the maximum supported width
      if (resWidth > maxSupportedWidth) {
        previousValue.resolution = maxSupportedWidth >= 3840 ? '3840:2160' : '1920:1080';
        storeData('resolution', previousValue.resolution, null);
      }
      $('.videoResolutionMenu li').each(function() {
        if ($(this).data('value') === previousValue.resolution) {
          // Update the video resolution field based on the given value
          $('#selectResolution').text($(this).text()).attr('data-value', previousValue.resolution).data('value', previousValue.resolution);
        }
      });
    }
  });

  console.log('%c[index.js, loadUserDataCb]', 'color: green;', 'Load stored unlockAllFps preferences.');
  getData('unlockAllFps', function(previousValue) {
    if (previousValue.unlockAllFps == null) {
      document.querySelector('#unlockAllFpsBtn').MaterialSwitch.off(); // Set the default state
    } else if (previousValue.unlockAllFps == false) {
      document.querySelector('#unlockAllFpsBtn').MaterialSwitch.off();
    } else {
      document.querySelector('#unlockAllFpsBtn').MaterialSwitch.on();
    }
    // Handle the Unlocked FPS visibility based on switch state
    handleUnlockAllFps();
  });

  console.log('%c[index.js, loadUserDataCb]', 'color: green;', 'Load stored frameRate preferences.');
  getData('frameRate', function(previousValue) {
    if (previousValue.frameRate != null) {
      $('.videoFramerateMenu li').each(function() {
        if ($(this).data('value') === previousValue.frameRate) {
          // Update the video frame rate field based on the given value
          $('#selectFramerate').text($(this).text()).attr('data-value', previousValue.frameRate).data('value', previousValue.frameRate);
        }
      });
    }
  });

  console.log('%c[index.js, loadUserDataCb]', 'color: green;', 'Load stored bitrate preferences.');
  getData('bitrate', function(previousValue) {
    $('#bitrateSlider')[0].MaterialSlider.change(previousValue.bitrate != null ? previousValue.bitrate : '10');
    // Update the video bitrate field based on the given value
    $('#selectBitrate').html($('#bitrateSlider').val() + ' Mbps');
  });

  console.log('%c[index.js, loadUserDataCb]', 'color: green;', 'Load stored framePacing preferences.');
  getData('framePacing', function(previousValue) {
    if (previousValue.framePacing == null) {
      document.querySelector('#framePacingBtn').MaterialSwitch.on(); // Set the default state
    } else if (previousValue.framePacing == false) {
      document.querySelector('#framePacingBtn').MaterialSwitch.off();
    } else {
      document.querySelector('#framePacingBtn').MaterialSwitch.on();
    }
  });

  console.log('%c[index.js, loadUserDataCb]', 'color: green;', 'Load stored hostAddressFieldMode preferences.');
  getData('hostAddressFieldMode', function(previousValue) {
    if (previousValue.hostAddressFieldMode == null) {
      document.querySelector('#hostAddressFieldModeBtn').MaterialSwitch.off(); // Set the default state
    } else if (previousValue.hostAddressFieldMode == false) {
      document.querySelector('#hostAddressFieldModeBtn').MaterialSwitch.off();
    } else {
      document.querySelector('#hostAddressFieldModeBtn').MaterialSwitch.on();
    }
    // Handle the host address field visibility based on switch state
    handleHostAddressFieldMode();
  });

  console.log('%c[index.js, loadUserDataCb]', 'color: green;', 'Load stored sortAppsList preferences.');
  getData('sortAppsList', function(previousValue) {
    if (previousValue.sortAppsList == null) {
      document.querySelector('#sortAppsListBtn').MaterialSwitch.off(); // Set the default state
    } else if (previousValue.sortAppsList == false) {
      document.querySelector('#sortAppsListBtn').MaterialSwitch.off();
    } else {
      document.querySelector('#sortAppsListBtn').MaterialSwitch.on();
    }
  });

  console.log('%c[index.js, loadUserDataCb]', 'color: green;', 'Load stored optimizeGames preferences.');
  getData('optimizeGames', function(previousValue) {
    if (previousValue.optimizeGames == null) {
      document.querySelector('#optimizeGamesBtn').MaterialSwitch.off(); // Set the default state
    } else if (previousValue.optimizeGames == false) {
      document.querySelector('#optimizeGamesBtn').MaterialSwitch.off();
    } else {
      document.querySelector('#optimizeGamesBtn').MaterialSwitch.on();
    }
  });

  console.log('%c[index.js, loadUserDataCb]', 'color: green;', 'Load stored quitAppAfter preferences.');
  getData('quitAppAfter', function(previousValue) {
    if (previousValue.quitAppAfter == null) {
      document.querySelector('#quitAppAfterBtn').MaterialSwitch.off(); // Set the default state
    } else if (previousValue.quitAppAfter == false) {
      document.querySelector('#quitAppAfterBtn').MaterialSwitch.off();
    } else {
      document.querySelector('#quitAppAfterBtn').MaterialSwitch.on();
    }
  });

  console.log('%c[index.js, loadUserDataCb]', 'color: green;', 'Load stored swapMouseButtons preferences.');
  getData('swapMouseButtons', function(previousValue) {
    if (previousValue.swapMouseButtons == null) {
      document.querySelector('#swapMouseButtonsBtn').MaterialSwitch.off(); // Set the default state
    } else if (previousValue.swapMouseButtons == false) {
      document.querySelector('#swapMouseButtonsBtn').MaterialSwitch.off();
    } else {
      document.querySelector('#swapMouseButtonsBtn').MaterialSwitch.on();
    }
  });

  console.log('%c[index.js, loadUserDataCb]', 'color: green;', 'Load stored rumbleFeedback preferences.');
  getData('rumbleFeedback', function(previousValue) {
    if (previousValue.rumbleFeedback == null) {
      document.querySelector('#rumbleFeedbackBtn').MaterialSwitch.off(); // Set the default state
    } else if (previousValue.rumbleFeedback == false) {
      document.querySelector('#rumbleFeedbackBtn').MaterialSwitch.off();
    } else {
      document.querySelector('#rumbleFeedbackBtn').MaterialSwitch.on();
    }
  });

  console.log('%c[index.js, loadUserDataCb]', 'color: green;', 'Load stored mouseEmulation preferences.');
  getData('mouseEmulation', function(previousValue) {
    if (previousValue.mouseEmulation == null) {
      document.querySelector('#mouseEmulationBtn').MaterialSwitch.off(); // Set the default state
    } else if (previousValue.mouseEmulation == false) {
      document.querySelector('#mouseEmulationBtn').MaterialSwitch.off();
    } else {
      document.querySelector('#mouseEmulationBtn').MaterialSwitch.on();
    }
  });

  console.log('%c[index.js, loadUserDataCb]', 'color: green;', 'Load stored flipABfaceButtons preferences.');
  getData('flipABfaceButtons', function(previousValue) {
    if (previousValue.flipABfaceButtons == null) {
      document.querySelector('#flipABfaceButtonsBtn').MaterialSwitch.off(); // Set the default state
    } else if (previousValue.flipABfaceButtons == false) {
      document.querySelector('#flipABfaceButtonsBtn').MaterialSwitch.off();
    } else {
      document.querySelector('#flipABfaceButtonsBtn').MaterialSwitch.on();
    }
  });

  console.log('%c[index.js, loadUserDataCb]', 'color: green;', 'Load stored flipXYfaceButtons preferences.');
  getData('flipXYfaceButtons', function(previousValue) {
    if (previousValue.flipXYfaceButtons == null) {
      document.querySelector('#flipXYfaceButtonsBtn').MaterialSwitch.off(); // Set the default state
    } else if (previousValue.flipXYfaceButtons == false) {
      document.querySelector('#flipXYfaceButtonsBtn').MaterialSwitch.off();
    } else {
      document.querySelector('#flipXYfaceButtonsBtn').MaterialSwitch.on();
    }
  });

  console.log('%c[index.js, loadUserDataCb]', 'color: green;', 'Load stored audioBackend preferences.');
  getData('audioBackend', function(previousValue) {
    if (previousValue.audioBackend != null) {
      $('.audioBackendMenu li').each(function() {
        if ($(this).data('value') === previousValue.audioBackend) {
          // Update the audio backend field based on the given value
          $('#selectAudioBackend').text($(this).text()).attr('data-value', previousValue.audioBackend).data('value', previousValue.audioBackend);
        }
      });
    }
    // Show the settings of the stored audio backend
    updateAudioBackendSettings();
  });

  console.log('%c[index.js, loadUserDataCb]', 'color: green;', 'Load stored audioConfig preferences.');
  getData('audioConfig', function(previousValue) {
    if (previousValue.audioConfig != null) {
      $('.audioConfigMenu li').each(function() {
        if ($(this).data('value') === previousValue.audioConfig) {
          // Update the audio configuration field based on the given value
          $('#selectAudioConfig').text($(this).text()).attr('data-value', previousValue.audioConfig).data('value', previousValue.audioConfig);
        }
      });
    }
  });

  console.log('%c[index.js, loadUserDataCb]', 'color: green;', 'Load stored audioSync preferences.');
  getData('audioSync', function(previousValue) {
    if (previousValue.audioSync == null) {
      document.querySelector('#audioSyncBtn').MaterialSwitch.off(); // Set the default state
    } else if (previousValue.audioSync == false) {
      document.querySelector('#audioSyncBtn').MaterialSwitch.off();
    } else {
      document.querySelector('#audioSyncBtn').MaterialSwitch.on();
    }
  });

  console.log('%c[index.js, loadUserDataCb]', 'color: green;', 'Load stored audioJitter preferences.');
  getData('audioJitter', function(previousValue) {
    $('#jitterSlider')[0].MaterialSlider.change(previousValue.audioJitter != null ? previousValue.audioJitter : '100');
    // Update the audio jitter buffer field based on the given value
    $('#selectAudioJitter').html($('#jitterSlider').val() + ' ms');
  });

  console.log('%c[index.js, loadUserDataCb]', 'color: green;', 'Load stored playHostAudio preferences.');
  getData('playHostAudio', function(previousValue) {
    if (previousValue.playHostAudio == null) {
      document.querySelector('#playHostAudioBtn').MaterialSwitch.off(); // Set the default state
    } else if (previousValue.playHostAudio == false) {
      document.querySelector('#playHostAudioBtn').MaterialSwitch.off();
    } else {
      document.querySelector('#playHostAudioBtn').MaterialSwitch.on();
    }
  });

  console.log('%c[index.js, loadUserDataCb]', 'color: green;', 'Load stored decryptHostAudio preferences.');
  getData('decryptHostAudio', function(previousValue) {
    if (previousValue.decryptHostAudio == null) {
      document.querySelector('#decryptHostAudioBtn').MaterialSwitch.off(); // Set the default state
    } else if (previousValue.decryptHostAudio == false) {
      document.querySelector('#decryptHostAudioBtn').MaterialSwitch.off();
    } else {
      document.querySelector('#decryptHostAudioBtn').MaterialSwitch.on();
    }
  });

  console.log('%c[index.js, loadUserDataCb]', 'color: green;', 'Load stored videoCodec preferences.');
  getData('videoCodec', function(previousValue) {
    if (previousValue.videoCodec != null) {
      $('.videoCodecMenu li').each(function() {
        if ($(this).data('value') === previousValue.videoCodec) {
          // Update the video codec field based on the given value
          $('#selectCodec').text($(this).text()).attr('data-value', previousValue.videoCodec).data('value', previousValue.videoCodec);
        }
      });
    }
  });

  console.log('%c[index.js, loadUserDataCb]', 'color: green;', 'Load stored hdrMode preferences.');
  getData('hdrMode', function(previousValue) {
    if (previousValue.hdrMode == null) {
      if (isHdrCapable) {
        document.querySelector('#hdrModeBtn').MaterialSwitch.off(); // Set the default state
      } else {
        document.querySelector('#hdrModeBtn').MaterialSwitch.off(); // Turn off for TVs that are not HDR compatible
        document.querySelector('#hdrModeBtn').MaterialSwitch.disable(); // Disable the switch to prevent user interaction
      }
    } else if (previousValue.hdrMode == false) {
      document.querySelector('#hdrModeBtn').MaterialSwitch.off();
    } else {
      document.querySelector('#hdrModeBtn').MaterialSwitch.on();
    }
  });

  console.log('%c[index.js, loadUserDataCb]', 'color: green;', 'Load stored fullRange preferences.');
  getData('fullRange', function(previousValue) {
    if (previousValue.fullRange == null) {
      document.querySelector('#fullRangeBtn').MaterialSwitch.off(); // Set the default state
    } else if (previousValue.fullRange == false) {
      document.querySelector('#fullRangeBtn').MaterialSwitch.off();
    } else {
      document.querySelector('#fullRangeBtn').MaterialSwitch.on();
    }
  });

  console.log('%c[index.js, loadUserDataCb]', 'color: green;', 'Load stored gameMode preferences.');
  getData('gameMode', function(previousValue) {
    const isForceGMVariant = checkForceGMVariant();
    if (previousValue.gameMode == null) {
      if (parseFloat(platformVer) >= 9.0) {
        document.querySelector('#gameModeBtn').MaterialSwitch.off(); // Turn off for Tizen 9.0 and newer to prevent encountering compatibility issues
      } else if (isForceGMVariant || parseFloat(platformVer) === 5.5) {
        document.querySelector('#gameModeBtn').MaterialSwitch.off(); // Turn off for ForceGM variant and Tizen 5.5 due to lack of support
        document.querySelector('#gameModeBtn').MaterialSwitch.disable(); // Disable the switch to prevent user interaction
      } else {
        document.querySelector('#gameModeBtn').MaterialSwitch.on(); // Turn on for compatible Tizen versions to take advantage of Ultra Low Latency mode
      }
    } else if (previousValue.gameMode == false) {
      document.querySelector('#gameModeBtn').MaterialSwitch.off();
    } else {
      document.querySelector('#gameModeBtn').MaterialSwitch.on();
    }
  });

  console.log('%c[index.js, loadUserDataCb]', 'color: green;', 'Load stored optimizeBitrate preferences.');
  getData('optimizeBitrate', function(previousValue) {
    if (previousValue.optimizeBitrate == null) {
      document.querySelector('#optimizeBitrateBtn').MaterialSwitch.off(); // Set the default state
    } else if (previousValue.optimizeBitrate == false) {
      document.querySelector('#optimizeBitrateBtn').MaterialSwitch.off();
    } else {
      document.querySelector('#optimizeBitrateBtn').MaterialSwitch.on();
    }
  });

  console.log('%c[index.js, loadUserDataCb]', 'color: green;', 'Load stored disableWarnings preferences.');
  getData('disableWarnings', function(previousValue) {
    if (previousValue.disableWarnings == null) {
      document.querySelector('#disableWarningsBtn').MaterialSwitch.off(); // Set the default state
    } else if (previousValue.disableWarnings == false) {
      document.querySelector('#disableWarningsBtn').MaterialSwitch.off();
    } else {
      document.querySelector('#disableWarningsBtn').MaterialSwitch.on();
    }
  });

  console.log('%c[index.js, loadUserDataCb]', 'color: green;', 'Load stored performanceStats preferences.');
  getData('performanceStats', function(previousValue) {
    if (previousValue.performanceStats == null) {
      document.querySelector('#performanceStatsBtn').MaterialSwitch.off(); // Set the default state
    } else if (previousValue.performanceStats == false) {
      document.querySelector('#performanceStatsBtn').MaterialSwitch.off();
    } else {
      document.querySelector('#performanceStatsBtn').MaterialSwitch.on();
    }
  });
}

// Load stored HTTP certificates and unique ID from IndexedDB
function loadHTTPCerts() {
  console.log('%c[index.js, loadHTTPCerts]', 'color: green;', 'Loading stored HTTP certificates...');
  openIndexDB(loadHTTPCertsCb);
}

// Callback function to handle the loaded HTTP certificates and unique ID
function loadHTTPCertsCb() {
  console.log('%c[index.js, loadHTTPCertsCb]', 'color: green;', 'Load the HTTP certificate and unique ID if they are already available.');
  // Load the saved certificate from IndexedDB
  getData('cert', function(savedCert) {
    // Check if a certificate is already saved in IndexedDB
    if (savedCert.cert != null) {
      pairingCert = savedCert.cert;
    }
    // Load the saved unique ID from IndexedDB
    getData('uniqueid', function(savedUniqueid) {
      // Check if a unique ID is already saved in IndexedDB
      if (savedUniqueid && savedUniqueid.uniqueid != null) {
        myUniqueid = savedUniqueid.uniqueid;
      } else {
        myUniqueid = uniqueid();
        storeData('uniqueid', myUniqueid, null);
      }
      // If we couldn't load a certificate, generate a new one and store it in IndexedDB
      if (!pairingCert) { 
        console.warn('%c[index.js, loadHTTPCertsCb]', 'color: orange;', 'Warning: Local certificate not found! Generating a new one...');
        sendMessage('makeCert', []).then(function(cert) {
          storeData('cert', cert, null);
          pairingCert = cert;
          console.info('%c[index.js, loadHTTPCertsCb]', 'color: green;', 'Generated new certificate: ', cert);
        }, function(failedCert) {
          console.error('%c[index.js, loadHTTPCertsCb]', 'color: red;', 'Error: Failed to generate a new certificate! Returned error was: \n', failedCert + '!');
        }).then(function(ret) {
          sendMessage('httpInit', [pairingCert.cert, pairingCert.privateKey, myUniqueid]).then(function(ret) {
            restoreUiAfterWasmLoad();
          }, function(failedInit) {
            console.error('%c[index.js, loadHTTPCertsCb]', 'color: red;', 'Error: Failed HTTP initialization! Returned error was: ', failedInit + '!');
          });
        });
      } else {
        sendMessage('httpInit', [pairingCert.cert, pairingCert.privateKey, myUniqueid]).then(function(ret) {
          restoreUiAfterWasmLoad();
        }, function(failedInit) {
          console.error('%c[index.js, loadHTTPCertsCb]', 'color: red;', 'Error: Failed HTTP initialization! Returned error was: ', failedInit + '!');
        });
      }
      // load previously connected hosts, which have been killed into an object, and revive them back into a class
      getData('hosts', function(previousValue) {
        hosts = previousValue.hosts != null ? previousValue.hosts : {};
        for (var hostUID in hosts) { // Programmatically add each new host
          var revivedHost = new NvHTTP(hosts[hostUID].address, myUniqueid, hosts[hostUID].userEnteredAddress, hosts[hostUID].macAddress);
          Object.assign(revivedHost, hosts[hostUID]);
          revivedHost._memCachedApplist = null; // Prevent using the app list cache from a previous session
          revivedHost.httpPort = hosts[hostUID].httpPort || ((hosts[hostUID].httpsPort || 47984) + 5);
          revivedHost.httpsPort = hosts[hostUID].httpsPort || (revivedHost.httpPort - 5);
          revivedHost.externalPort = hosts[hostUID].externalPort || revivedHost.httpPort;
          revivedHost.serverUid = hosts[hostUID].serverUid;
          revivedHost.externalIP = hosts[hostUID].externalIP;
          revivedHost.hostname = hosts[hostUID].hostname;
          revivedHost.ppkstr = hosts[hostUID].ppkstr;
          revivedHost.autoWolEnabled = hosts[hostUID].autoWolEnabled || false;
          hosts[hostUID] = revivedHost;
          addHostToGrid(revivedHost);
        }
        isHostsLoaded = true;
        // Load stored preview app lists and update Smart Hub Preview tiles.
        // Using the persisted list avoids requiring live host connections at startup.
        getData('previewApps', function(storedPreview) {
          _previewApps = (storedPreview.previewApps != null) ? storedPreview.previewApps : {};
          updatePreviewData();
        });
        console.log('%c[index.js, loadHTTPCertsCb]', 'color: green;', 'Loading previously connected hosts...');
        
        // Immediately start polling known hosts so they are ready for Smart Hub or instant clicks.
        // We wait for all known hosts to finish their initial ping before launching the subnet scanner
        // to guarantee that the 254 scanner requests don't choke the network stack and cause known hosts to timeout.
        startPollingHosts().then(() => {
          // Start the subnet scanner to discover new hosts on the local network
          if (typeof startSubnetScanner === 'function') {
            snackbarLog('Scanning the local network to discover new hosts...');
            // Stop background polling while sweeping the subnet to prevent network exhaustion
            stopPollingHosts();
            startSubnetScanner().then(() => {
              isSubnetScanFinished = true;
              startPollingHosts();
            }).catch(() => {
              isSubnetScanFinished = true;
              startPollingHosts();
            });
          } else {
            isSubnetScanFinished = true;
          }
        });
      });
    });
  });
}

// Navigates to a specific host once it has been loaded and becomes available.
// Polls the hosts object at 1-second intervals for up to 30 seconds.
function waitForHostAndNavigate(serverUid) {
  var attempts = 0;
  var interval = setInterval(function() {
    attempts++;
    var host = hosts[serverUid];
    // If the host is found and is online, navigate to it. If the host is not found after 30 seconds, log a warning.
    if (host && (host.online || isSubnetScanFinished)) {
      clearInterval(interval);
      console.log('%c[index.js, waitForHostAndNavigate]', 'color: green;', 'Host found for deep link, navigating: ' + serverUid);
      hostChosen(host);
    } else if (!host && isHostsLoaded) {
      clearInterval(interval);
      console.warn('%c[index.js, waitForHostAndNavigate]', 'color: orange;', 'Host ' + serverUid + ' no longer exists in Moonlight.');
      snackbarLogLong('The selected host is no longer available on Moonlight.');
      // Update the Smart Hub Preview tiles to remove the host that no longer exists
      if (typeof updatePreviewData === 'function') {
        updatePreviewData();
      }
    } else if (attempts > 30) {
      clearInterval(interval);
      console.warn('%c[index.js, waitForHostAndNavigate]', 'color: orange;', 'Warning: Timed out waiting for host ' + serverUid + ' to load.');
      // If the host is still present in the hosts object, attempt to navigate to it anyway.
      if (host) {
        // Fallback to trigger offline error or Auto WOL
        hostChosen(host);
      }
    }
  }, 1000);
}

// Navigates to a specific app on a host from a Smart Hub Preview deep link.
// Waits for the host to load, then checks availability and whether the app still exists.
// - If the host is offline: removes it from preview and returns to the Moonlight home screen.
// - If the app no longer exists on the server: connects to the host and shows the current app list.
// - If the app exists: connects to the host and navigates directly to the app list.
function waitForHostAndNavigateToApp(serverUid, appId) {
  var attempts = 0;
  var interval = setInterval(function() {
    attempts++;
    var host = hosts[serverUid];
    // If the host is found and is online, check whether the requested app still exists. If the host is not found after 30 seconds, log a warning.
    if (host && (host.online || isSubnetScanFinished)) {
      clearInterval(interval);
      console.log('%c[index.js, waitForHostAndNavigateToApp]', 'color: green;', 'Host found for deep link, checking availability: ' + serverUid);

      // Check whether the host is online before trying to connect
      if (!host.online) {
        hostChosen(host, function() {
          // Success callback: The host is now online. Retry the deep link navigation.
          waitForHostAndNavigateToApp(serverUid, appId);
        });
        return;
      }

      // Host is online: check whether the requested app still exists
      host.getAppListWithCacheFlush().then(function(appList) {
        // Find the existing switch element
        const sortAppsListSwitch = document.getElementById('sortAppsListSwitch');
        // Defines the sort order based on the state of the switch
        const sortOrder = sortAppsListSwitch.checked ? 'DESC' : 'ASC';
        // If game grid is populated, sort the app list
        const sortedAppList = sortTitles(appList, sortOrder);

        // Check if Smart Hub Preview is supported and update the preview cache with the latest app list
        if (_isSmartHubSupported) {
          // Preserve existing image paths from the previous preview cache
          var oldApps = (_previewApps[serverUid] && _previewApps[serverUid].apps) || [];
          // Update the preview with the latest app list from this successful connection
          _previewApps[serverUid] = {
            hostname: host.hostname,
            address: host.address,
            apps: sortedAppList.map(function(app) {
              // Find the corresponding app in the old preview cache by matching the app ID
              var oldApp = oldApps.find(function(a) {
                return a.id === app.id; 
              });
              // Create a new app object with the latest title and ID
              var newApp = {
                id: app.id, title: app.title
              };
              // If the app existed in the old preview cache, preserve its imageUri and txtPath if they exist
              if (oldApp) {
                // Preserve the imageUri if it exists in the old app object
                if (oldApp.imageUri) {
                  newApp.imageUri = oldApp.imageUri;
                }
                // Preserve the txtPath if it exists in the old app object
                if (oldApp.txtPath) {
                  newApp.txtPath = oldApp.txtPath;
                }
              }
              return newApp;
            })
          };
          // Save the updated preview cache to IndexedDB and update the Smart Hub Preview tiles
          savePreviewApps();
          updatePreviewData();
        }

        // Check if the requested app still exists in the host's app list
        var appExists = appList.some(function(app) {
          return app.id === appId;
        });
        // If the app exists, connect to the host and navigate to the app list, then auto-launch the app. If the app no longer exists, connect to the host and show the current app list.
        if (appExists) {
          // App still exists: connect, show the app list, and auto-launch the app
          console.log('%c[index.js, waitForHostAndNavigateToApp]', 'color: green;', 'App ' + appId + ' found, launching app from deep link.');
          hostChosen(host);
          // Wait for the app list to render, then scroll to the app and launch it automatically.
          // This ensures the app list is in the navigation stack so Back returns correctly:
          // streaming session → app list → Moonlight home screen.
          var gameStartAttempts = 0;
          var gameStartInterval = setInterval(function() {
            gameStartAttempts++;
            var gameContainer = document.getElementById('game-container-' + appId);
            // If the game container is found, scroll to it and start the game. If not found after 30 attempts, log a warning.
            if (gameContainer) {
              clearInterval(gameStartInterval);
              gameContainer.scrollIntoView({ behavior: 'smooth', block: 'center' });
              startGame(host, appId);
            } else if (gameStartAttempts > 30) {
              clearInterval(gameStartInterval);
              console.warn('%c[index.js, waitForHostAndNavigateToApp]', 'color: orange;', 'Warning: Timed out waiting for game container for app ' + appId + ' to appear.');
            }
          }, 200);
        } else {
          // App no longer exists: connect to host and show the current app list
          console.warn('%c[index.js, waitForHostAndNavigateToApp]', 'color: orange;', 'App ' + appId + ' not found on host, showing current app list.');
          snackbarLogLong('The selected app is no longer available on this host. Showing the current app list.');
          hostChosen(host);
        }
      }, function() {
        // Could not fetch app list (host may have gone offline during the check)
        hostChosen(host);
      });
    } else if (!host && isHostsLoaded) {
      clearInterval(interval);
      console.warn('%c[index.js, waitForHostAndNavigateToApp]', 'color: orange;', 'Host ' + serverUid + ' no longer exists in Moonlight.');
      snackbarLogLong('The selected host is no longer available on Moonlight.');
      // Update the Smart Hub Preview tiles to remove the host that no longer exists
      if (typeof updatePreviewData === 'function') {
        updatePreviewData();
      }
    } else if (attempts > 30) { // 30s timeout
      clearInterval(interval);
      console.warn('%c[index.js, waitForHostAndNavigateToApp]', 'color: orange;', 'Warning: Timed out waiting for host ' + serverUid + ' to load.');
      // If the host is still present in the hosts object, attempt to navigate to it anyway.
      if (host) {
        // Fallback to trigger offline error or Auto WOL
        hostChosen(host);
      }
    }
  }, 1000);
}

// Handles deep link navigation when the app is launched from a Smart Hub Preview tile.
// Reads the PAYLOAD from AppControl data and navigates to the appropriate host and app.
function handleDeepLink() {
  // Check if Smart Hub Preview is supported on this device. If not, skip deep link handling.
  if (!_isSmartHubSupported) {
    return;
  }
  try {
    var reqAppControl = tizen.application.getCurrentApplication().getRequestedAppControl();
    // If no requested app control is found, log a warning and skip deep link handling.
    if (!reqAppControl) {
      console.warn('%c[index.js, handleDeepLink]', 'color: orange;', 'Warning: No requested app control found, skipping deep link handling!');
      return;
    }

    var appControlData = reqAppControl.appControl.data;
    console.log('%c[index.js, handleDeepLink]', 'color: green;', 'App control data: ' + JSON.stringify(appControlData));

    // Look for the PAYLOAD key in the app control data, which contains the deep link action data.
    for (var i = 0; i < appControlData.length; i++) {
      // If PAYLOAD is found, parse the action data and navigate to the appropriate host and app.
      if (appControlData[i].key === 'PAYLOAD') {
        var payload = JSON.parse(appControlData[i].value[0]);
        var actionData = JSON.parse(payload.values);
        console.log('%c[index.js, handleDeepLink]', 'color: green;', 'Deep link action data: ', actionData);
        // Navigate based on the action data: if both serverUid and appId are present, navigate to the specific app;
        // if only serverUid is present, navigate to the host's app list.
        if (actionData.serverUid && actionData.appId !== null && actionData.appId !== undefined) {
          // App-level deep link from a preview tile: navigate to the specific host and app
          waitForHostAndNavigateToApp(actionData.serverUid, actionData.appId);
        } else if (actionData.serverUid) {
          // Host-level deep link: navigate to the host's app list
          waitForHostAndNavigate(actionData.serverUid);
        }
        break;
      }
    }
  } catch (e) {
    console.error('%c[index.js, handleDeepLink]', 'color: red;', 'Error: No deep link or error processing it: ' + e.message);
  }
}

// Builds Smart Hub Preview tiles from the cached per-host app lists and sends the
// preview data to the background service, which calls webapis.preview.setPreviewData().
// The webapis.preview API is only accessible from within a Tizen background service.
// The preview is populated only from successfully connected hosts (stored in _previewApps).
function updatePreviewData() {
  try {
    var packageId = tizen.application.getCurrentApplication().appInfo.packageId;
    // If Smart Hub Preview is not supported on this device, log a message and skip the update.
    if (!_isSmartHubSupported) {
      console.log('%c[index.js, updatePreviewData]', 'color: green;', 'Smart Hub Preview is not supported on this device. Skipping!');
      return;
    }

    // Build one section per host that has a cached app list
    // Smart Hub supports a maximum of 40 tiles across all sections
    var sections = [];
    var totalTiles = 0;
    var SMART_HUB_MAX_TILES = 40;

    // Iterate through each host in the _previewApps object to create sections and tiles
    Object.keys(_previewApps).forEach(function(serverUid) {
      var entry = _previewApps[serverUid];
      // Skip hosts that have no apps or an empty app list
      if (!entry || !entry.apps || entry.apps.length === 0) {
        console.error('%c[index.js, updatePreviewData]', 'color: red;', 'Error: No apps found for host ' + serverUid);
        return;
      }
      // Stop adding sections once the Smart Hub tile limit is reached
      if (totalTiles >= SMART_HUB_MAX_TILES) {
        return;
      }
      // Only include as many apps as can fit within the remaining tile limit
      var remainingTiles = SMART_HUB_MAX_TILES - totalTiles;
      var apps = entry.apps.slice(0, remainingTiles);
      // Create a tile for each app in the host's app list, including the title, subtitle, and action data
      var tiles = apps.map(function(app, index) {
        // Each tile object accepts a `position` attribute. By explicitly setting
        // the global position, we override the native behavior and enforce our
        // custom sorting (A-Z or Z-A).
        var tile = {
          title: app.title,
          subtitle: entry.hostname,
          action_data: JSON.stringify({
            serverUid: serverUid, address: entry.address, appId: app.id
          }),
          is_playable: true,
          position: totalTiles + index
        };
        // Preserve the imageUri from the cached app list if they exist
        if (app.imageUri) {
          tile.image_url = app.imageUri;
        }
        // Preserve the txtPath from the cached app list if they exist
        if (app.txtPath) {
          tile.txtPath = app.txtPath;
        }
        return tile;
      });
      // Update the total tile count after adding this host's tiles
      totalTiles += tiles.length;
      // Only add the section if it contains tiles
      if (tiles.length > 0) {
        sections.push({
          title: entry.hostname, tiles: tiles
        });
      }
    });

    // If no sections were created, log a message indicating that the Smart Hub Preview will be cleared
    if (sections.length === 0) {
      console.log('%c[index.js, updatePreviewData]', 'color: green;', 'No preview app data found, clearing Smart Hub Preview.');
    }

    // Create the previewData object containing the sections to send to the background service
    var previewData = {
      sections: sections
    };

    // Launch the background service with the preview data via AppControl
    var serviceId = packageId + '.service';
    console.log('%c[index.js, updatePreviewData]', 'color: green;', 'Launching Smart Hub service with preview data: ', previewData);

    // Set up local message port to receive responses from the service
    if (_smartHubLocalMessagePort && _smartHubMessagePortListener !== null) {
      try {
        _smartHubLocalMessagePort.removeMessagePortListener(_smartHubMessagePortListener);
      } catch (e) {
        // Ignore listener removal errors
        console.error('%c[index.js, updatePreviewData]', 'color: red;', 'Error removing previous Smart Hub message port listener: ' + e.message);
      }
    }

    // Request a local message port for communication with the background service
    _smartHubLocalMessagePort = tizen.messageport.requestLocalMessagePort(packageId);
    // Add a message port listener to handle responses from the background service
    _smartHubMessagePortListener = _smartHubLocalMessagePort.addMessagePortListener(function(uiData) {
      console.log('%c[index.js, updatePreviewData]', 'color: green;', 'Received from Smart Hub service: ' + uiData[0].value);
      // If the service indicates that it is stopping or exiting, remove the message port listener to clean up resources
      if (uiData[0].value === 'Service stopping...' || uiData[0].value === 'Service exiting...') {
        try {
          _smartHubLocalMessagePort.removeMessagePortListener(_smartHubMessagePortListener);
          _smartHubMessagePortListener = null;
        } catch (e) {
          // Ignore listener removal errors
          console.error('%c[index.js, updatePreviewData]', 'color: red;', 'Error removing Smart Hub message port listener: ' + e.message);
        }
      }
    });

    // Launch the background service with the preview data via AppControl
    tizen.application.launchAppControl(
      new tizen.ApplicationControl(
        'http://tizen.org/appcontrol/operation/pick', null, 'image/jpeg', null,
        [new tizen.ApplicationControlData('Preview', [JSON.stringify(previewData)])]
      ), serviceId, function() {
        console.log('%c[index.js, updatePreviewData]', 'color: green;', 'Preview data sent to service: ' + serviceId);
      }, function(err) {
        console.error('%c[index.js, updatePreviewData]', 'color: red;', 'Failed to launch Smart Hub service: ' + err.message);
      }
    );
  } catch (e) {
    console.error('%c[index.js, updatePreviewData]', 'color: red;', 'Error while updating Smart Hub preview data: ' + e.message);
  }
}

// Probes the background service to determine whether Smart Hub Preview is supported on this device.
function probeSmartHubSupport() {
  return new Promise(function(resolve) {
    // Check localStorage cache first
    var cached = localStorage.getItem('smartHubSupported');
    // If cached value exists, use it to determine Smart Hub support
    if (cached !== null) {
      _isSmartHubSupported = cached === 'true';
      console.log('%c[index.js, probeSmartHubSupport]', 'color: green;', 'Smart Hub support (cached): ' + _isSmartHubSupported);
      resolve();
      return;
    }

    // First launch: probe the service
    var packageId = tizen.application.getCurrentApplication().appInfo.packageId;
    var serviceId = packageId + '.service';
    
    try {
      var probePort = tizen.messageport.requestLocalMessagePort(packageId);
      var probeListener = probePort.addMessagePortListener(function(data) {
        var key = data[0].key;
        // Only handle messages with the key 'PROBE'; ignore others
        if (key !== 'PROBE') {
          return;
        }
        // The service responds with a value indicating whether Smart Hub Preview is supported
        var value = data[0].value;
        _isSmartHubSupported = (value === 'SMART_HUB_SUPPORTED');
        localStorage.setItem('smartHubSupported', String(_isSmartHubSupported));
        console.log('%c[index.js, probeSmartHubSupport]', 'color: green;', 'Smart Hub support (probed): ' + _isSmartHubSupported);
        try {
          probePort.removeMessagePortListener(probeListener);
        } catch(e) {
          console.error('%c[index.js, probeSmartHubSupport]', 'color: red;', 'Error removing Smart Hub probe listener: ' + e.message);
        }
        resolve();
      });

      // Launch service with Probe request
      tizen.application.launchAppControl(
        new tizen.ApplicationControl(
          'http://tizen.org/appcontrol/operation/pick', null, null, null,
          [new tizen.ApplicationControlData('Probe', ['check'])]
        ), serviceId, function() {
          console.log('%c[index.js, probeSmartHubSupport]', 'color: green;', 'Probe sent to service.');
        }, function(err) {
          // Service launch failed — assume not supported
          console.warn('%c[index.js, probeSmartHubSupport]', 'color: orange;', 'Probe failed: ' + err.message);
          _isSmartHubSupported = false;
          localStorage.setItem('smartHubSupported', 'false');
          resolve();
        }
      );
    } catch (e) {
      console.warn('%c[index.js, probeSmartHubSupport]', 'color: orange;', 'Error probing Smart Hub support: ' + e.message);
      _isSmartHubSupported = false;
      localStorage.setItem('smartHubSupported', 'false');
      resolve();
    }
  });
}

// Called when the window has finished loading. Initializes Samsung keys, special keys, loads user data, and probes Smart Hub support.
function onWindowLoad() {
  // Check if the application is running on a Tizen device
  if (window.tizen === undefined) {
    console.log('%c[index.js, onWindowLoad]', 'color: green;', 'Moonlight is not running on a Tizen device. Skipping Tizen-specific initialization!');
    return;
  } else {
    console.log('%c[index.js, onWindowLoad]', 'color: green;', 'Moonlight\'s main window loaded successfully.');
  }

  initSamsungKeys();
  initSpecialKeys();
  loadUserData();

  probeSmartHubSupport().then(function() {
    // Handle deep links from Smart Hub Preview tile clicks (initial launch)
    handleDeepLink();
    // Also handle deep links when the app is brought to the foreground via Smart Hub
    window.addEventListener('appcontrol', handleDeepLink);
  });
}

// Attach the onWindowLoad function to the window's load event
window.onload = onWindowLoad;

// Log visibility changes and stop an active stream when the app goes to the background to prevent TV resource issues
document.addEventListener('visibilitychange', function() {
  var isHidden = document.visibilityState === 'hidden';
  var details = 'Page visibility changed to ' + document.visibilityState + ' (stream active: ' + isInGame + ')';

  // Record when the page becomes hidden
  if (isHidden) {
    pageHiddenTimestamp = Date.now();
  } else if (pageHiddenTimestamp !== 0) {
    // Calculate how long the page was hidden
    details += ' after being hidden for ' + (Date.now() - pageHiddenTimestamp) + ' ms';
    pageHiddenTimestamp = 0;
  }

  console.log('%c[index.js, visibilitychange]', 'color: green;', details + '.');

  // Check if the page becomes hidden while a stream session is active
  if (isHidden && isInGame === true) {
    console.log('%c[index.js, visibilitychange]', 'color: green;', 'Stopping the stream session because Moonlight went to the background.');
    try {
      // Stop the stream to prevent background video decoding and network usage
      Module.stopStream();
      wasStreamStoppedInBackground = true;
    } catch (error) {
      console.error('%c[index.js, visibilitychange]', 'color: green;', 'Error: Failed to stop the stream session: ' + error);
    }
  } else if (!isHidden && wasStreamStoppedInBackground) {
    // Notify the user that they can resume the game
    wasStreamStoppedInBackground = false;
    snackbarLogLong('The stream was stopped because Moonlight went to the background. Select the game again to resume streaming.');
  }
});

// Gamepad connected events
window.addEventListener('gamepadconnected', function(e) {
  const connectedGamepad = e.gamepad;
  const gamepadIndex = connectedGamepad.index;
  const rumbleFeedbackSwitch = document.getElementById('rumbleFeedbackSwitch');
  console.log('%c[index.js, gamepadconnected]', 'color: green;', 'Gamepad connected:\n' + JSON.stringify(connectedGamepad), connectedGamepad);
  snackbarLog('Gamepad %1$s has been connected.', gamepadIndex);
  // Check if the rumble feedback switch is checked
  if (rumbleFeedbackSwitch.checked) {
    // Check if the connected gamepad has a vibrationActuator associated with it
    if (connectedGamepad.vibrationActuator) {
      console.log('%c[index.js, gamepadconnected]', 'color: green;', 'Playing rumble on the connected gamepad ' + gamepadIndex + '...');
      connectedGamepad.vibrationActuator.playEffect('dual-rumble', {
        startDelay: 0,
        duration: 500,
        weakMagnitude: 0.5,
        strongMagnitude: 0.5,
      });
    } else {
      console.warn('%c[index.js, gamepadconnected]', 'color: orange;', 'Warning: Connected gamepad ' + gamepadIndex + ' does not support the rumble feature!');
    }
  }
});

// Gamepad disconnected events
window.addEventListener('gamepaddisconnected', function(e) {
  const disconnectedGamepad = e.gamepad;
  const gamepadIndex = disconnectedGamepad.index;
  console.log('%c[index.js, gamepaddisconnected]', 'color: green;', 'Gamepad disconnected:\n' + JSON.stringify(disconnectedGamepad), disconnectedGamepad);
  snackbarLog('Gamepad %1$s has been disconnected.', gamepadIndex);
  console.warn('%c[index.js, gamepaddisconnected]', 'color: orange;', 'Warning: Lost connection to gamepad ' + gamepadIndex + '. Please reconnect your gamepad!');
});
