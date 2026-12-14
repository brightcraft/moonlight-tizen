/**
 * Samsung Smart Hub Preview Background Service for Moonlight
 *
 * This Tizen service runs in the background and receives preview data
 * from the main application via message ports, then sets it using
 * the Samsung webapis.preview API.
 *
 * The webapis.preview API is only accessible from within a Tizen service,
 * not from the main web application context.
 *
 * It also runs a lightweight local HTTP server to serve box art images
 * to the Smart Hub Preview renderer, bypassing strict cross-process file sandboxes.
 */
/* global tizen, webapis, module */

var packageId = tizen.application.getCurrentApplication().appInfo.packageId;
var applicationId = packageId + '.MoonlightWasm';
var remoteMessagePort;

var fs = null;
try {
  fs = require('fs');
} catch (e) {
  console.error('%c[service.js]', 'color: red;', '[SmartHub Service] fs module is not available: ' + e.message);
}

var http = null;
try {
  http = require('http');
} catch (e) {
  console.error('%c[service.js]', 'color: red;', '[SmartHub Service] http module is not available: ' + e.message);
}

var tvIp = '127.0.0.1';
var localServer = null;
var routeMap = {};

/**
 * Sends a message to the main application and logs it.
 * Service logs are not easily visible, so we relay messages back to the app.
 *
 * @param {string} value - Message to send and log
 */
function logAndSend(value) {
  console.log('%c[service.js, logAndSend]', 'color: green;', '[SmartHub Service] ' + value);
  sendMessage(value);
}

/**
 * Sends a message to the remote message port (main application).
 *
 * @param {string} value - Message value to send
 * @param {string} [key] - Message key (defaults to "KEY")
 */
function sendMessage(value, key) {
  key = key || 'KEY';
  // Request the remote message port if not already obtained
  if (remoteMessagePort === undefined) {
    try {
      remoteMessagePort = tizen.messageport.requestRemoteMessagePort(applicationId, packageId);
    } catch (e) {
      console.error('%c[service.js, sendMessage]', 'color: red;', '[SmartHub Service] Could not get remote message port: ' + e.message);
      return;
    }
  }
  // Send the message if the remote message port is available
  if (remoteMessagePort) {
    try {
      remoteMessagePort.sendMessage([{key: key, value: value}]);
    } catch (e) {
      console.error('%c[service.js, sendMessage]', 'color: red;', '[SmartHub Service] Error sending message: ' + e.message);
    }
  }
}

/**
 * Processes incoming app control data to extract and set preview data.
 */
function startLocalServer() {
  // Ensure the http and fs modules are available before starting the server
  if (!http) {
    logAndSend('startLocalServer aborted: http module is not available');
    return;
  }
  // Ensure the fs module is available before starting the server
  if (!fs) {
    logAndSend('startLocalServer aborted: fs module is not available');
    return;
  }
  // Check if the local server is already running to avoid multiple instances
  if (localServer) {
    logAndSend('Local HTTP server is already running on http://' + tvIp + ':8888');
    return;
  }
  // Create a local HTTP server to serve box art images for Smart Hub Preview
  localServer = http.createServer(function (req, res) {
    var route = require('url').parse(req.url).pathname; // Strip query string for cache-busting
    logAndSend('Local HTTP server received request for: ' + route);
    // Check if the requested route exists in the routeMap
    if (routeMap[route]) {
      var imagePath = routeMap[route];
      try {
        var binaryData = fs.readFileSync(imagePath);
        var contentType = route.toLowerCase().endsWith('.jpg') ? 'image/jpeg' : 'image/png';
        res.writeHead(200, {
          'Content-Type': contentType,
          'Content-Length': binaryData.length
        });
        res.end(binaryData);
        logAndSend('Successfully served binary image for ' + route + ' | Size: ' + Math.round(binaryData.length / 1024) + ' KB');
      } catch (err) {
        logAndSend('Error reading binary image file for ' + route + ': ' + err.message);
        res.writeHead(404);
        res.end();
      }
    } else {
      // Fallback for TV reboots when memory routeMap is empty
      if (route && route.startsWith('/preview-') && route.endsWith('.jpg')) {
        logAndSend('Attempting fallback disk resolution for: ' + route);
        var fallbackPaths = [
          '/opt/usr/home/owner/content/Documents' + route,
          '/home/owner/content/Documents' + route
        ];
        // Try each fallback path until one succeeds
        for (var i = 0; i < fallbackPaths.length; i++) {
          try {
            var fallbackData = fs.readFileSync(fallbackPaths[i]);
            var fallbackContentType = 'image/jpeg';
            res.writeHead(200, {
              'Content-Type': fallbackContentType,
              'Content-Length': fallbackData.length
            });
            res.end(fallbackData);
            logAndSend('Successfully served fallback binary image from ' + fallbackPaths[i]);
            return; // Exit on success
          } catch (fallbackErr) {
            // Ignore error and try the next path
            logAndSend('Fallback path not found or error reading: ' + fallbackErr.message);
          }
        }
      }
      logAndSend('Route not found in routeMap or fallbacks for: ' + route);
      res.writeHead(404);
      res.end();
    }
  });
  // Handle server errors gracefully and log them
  localServer.on('error', function(err) {
    logAndSend('Local HTTP server error: ' + err.message);
  });
  // Start listening on port 8888 for incoming HTTP requests
  localServer.listen(8888, '0.0.0.0', function() {
    logAndSend('Local HTTP server listening on http://0.0.0.0:8888 (TV IP: ' + tvIp + ')');
  });
}

/**
 * Handles incoming app control data, extracts preview information, and sets it using the webapis.preview API.
 */
function handleDataInRequest() {
  var isSupported = false;
  try {
    isSupported = typeof webapis !== 'undefined' && typeof webapis.preview !== 'undefined' && typeof webapis.preview.setPreviewData === 'function';
  } catch (e) {
    logAndSend('Error checking webapis.preview support: ' + e.message);
  }

  try {
    var reqAppControl = tizen.application.getCurrentApplication().getRequestedAppControl();
    // If no requested AppControl is found, log and start the local server if supported
    if (!reqAppControl) {
      logAndSend('No requested AppControl found.');
      if (isSupported) {
        startLocalServer();
      }
      return;
    }

    var appControlData = reqAppControl.appControl.data;
    // If the AppControl data is empty, log and start the local server if supported
    if (!appControlData || appControlData.length === 0) {
      logAndSend('AppControl data is empty.');
      if (isSupported) {
        startLocalServer();
      }
      return;
    }

    var foundPreview = false;
    // Iterate through the AppControl data to find keys for Probe and Preview
    for (var i = 0; i < appControlData.length; i++) {
      var key = appControlData[i].key;
      var value = appControlData[i].value;
      // Handle the 'Probe' key to check for Smart Hub support and exit the service
      if (key === 'Probe') {
        var probeResult = isSupported ? 'SMART_HUB_SUPPORTED' : 'SMART_HUB_NOT_SUPPORTED';
        sendMessage(probeResult, 'PROBE');
        logAndSend('Probe result: ' + probeResult);
        tizen.application.getCurrentApplication().exit();
        return;
      }
      // Handle the 'Preview' key to process and set the preview data
      if (key === 'Preview') {
        foundPreview = true;
        // If the webapis.preview API is not supported, log and exit the service
        if (!isSupported) {
          logAndSend('webapis.preview API is not available on this device. Smart Hub Preview is not supported.');
          tizen.application.getCurrentApplication().exit();
          return;
        }

        try {
          startLocalServer();
        } catch (serverErr) {
          logAndSend('Failed to start local HTTP server: ' + serverErr.message);
        }

        var previewData = value[0];
        var parsedPreviewData = JSON.parse(previewData);
        logAndSend('Preview data received. Size: ' + previewData.length + ' bytes');

        // Map each tile's image_url to its corresponding txtPath for local serving
        if (parsedPreviewData.sections) {
          parsedPreviewData.sections.forEach(function(section) {
            // Ensure section.tiles exists before iterating
            if (section.tiles) {
              section.tiles.forEach(function(tile) {
                // Only map routes for tiles that have both image_url and txtPath
                if (tile.image_url && tile.txtPath) {
                  var parsedUrl = require('url').parse(tile.image_url);
                  var route = parsedUrl.pathname;
                  routeMap[route] = tile.txtPath;
                  logAndSend('Mapped route ' + route + ' to ' + tile.txtPath);
                  
                  // Fallback to Samsung webapis to get the real IP
                  if (tvIp === '127.0.0.1') {
                    try {
                      if (typeof webapis !== 'undefined' && webapis.network) {
                        tvIp = webapis.network.getIp();
                        logAndSend('Obtained TV IP from webapis.network: ' + tvIp);
                      }
                    } catch(netErr) {
                      logAndSend('Failed to get IP from webapis.network: ' + netErr.message);
                    }
                  }

                  // Rewrite image_url to use the real IP address
                  tile.image_url = tile.image_url.replace('127.0.0.1', tvIp);
                  var logUrl = tile.image_url.length > 60 ? tile.image_url.substring(0, 60) + '...' : tile.image_url;
                  logAndSend('Prepared image_url: ' + logUrl);
                  // Strip unknown field before passing to Samsung API
                  delete tile.txtPath;
                }
              });
            }
          });
        }

        try {
          webapis.preview.setPreviewData(JSON.stringify(parsedPreviewData), function() {
              logAndSend('Preview set successfully. Service will remain alive to serve HTTP requests.');
              // tizen.application.getCurrentApplication().exit();
            }, function(e) {
              logAndSend('Preview data setting failed: ' + e.message);
              tizen.application.getCurrentApplication().exit();
            }
          );
        } catch (e) {
          logAndSend('Preview data setting exception: ' + e.message);
          tizen.application.getCurrentApplication().exit();
        }
      } else {
        logAndSend('Unhandled key: ' + key + ', value: ' + value);
      }
    }
    // If no 'Preview' key was found in the AppControl data, log a message
    if (!foundPreview) {
      logAndSend('No Preview key found in appControlData.');
    }
  } catch (e) {
    logAndSend('Error handling request: ' + e.message);
  }
}

// Exported onStart function for the service lifecycle
module.exports.onStart = function() {
  logAndSend('Service started.');
};

// Exported onRequest function for the service lifecycle
module.exports.onRequest = function() {
  logAndSend('Service request received.');
  try {
    handleDataInRequest();
  } catch (e) {
    logAndSend('Fatal error in handleDataInRequest: ' + e.message);
  }
};

// Exported onStop function for the service lifecycle
module.exports.onStop = function() {
  logAndSend('Service stopping...');
};

// Exported onExit function for the service lifecycle
module.exports.onExit = function() {
  logAndSend('Service exiting...');
};
