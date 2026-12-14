#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');

const REPO_ROOT = path.resolve(__dirname, '..', '..', '..');
const WASM_ROOT = path.join(REPO_ROOT, 'wasm');
const LOCALES_DIR = path.join(WASM_ROOT, 'static', 'locales');
const SOURCE_LOCALE = 'en-US';
const FILE_EXTENSIONS = new Set(['.js', '.html']);
const IGNORE_FILES = new Set(['jquery-2.2.0.min.js', 'material.min.js', 'platform.js']);

// Recursively walk through the directory and collect all files with the specified extensions, ignoring certain files and directories
function walk(dir, collector) {
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  // Loop through each entry in the directory
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    // Check if the entry is a directory
    if (entry.isDirectory()) {
      // Ignore certain directories (e.g., .git, node_modules) and recursively walk through the rest
      if (entry.name === '.git' || entry.name === 'node_modules') {
        continue;
      }
      walk(fullPath, collector);
      continue;
    }
    // Check if the entry is a file with the specified extensions and not in the ignore list
    if (!FILE_EXTENSIONS.has(path.extname(entry.name))) {
      continue;
    }
    // Check if the entry is in the ignore list
    if (IGNORE_FILES.has(entry.name)) {
      continue;
    }
    // Add the file to the collector
    collector.push(fullPath);
  }
}

// Decode a string by replacing escaped characters with their actual representations
function decodeString(value) {
  return value
    .replace(/\\'/g, "'")
    .replace(/\\"/g, '"')
    .replace(/\\`/g, '`')
    .replace(/\\n/g, '\n')
    .replace(/\\r/g, '\r')
    .replace(/\\t/g, '\t');
}

// Extract i18n keys from the content of a file and add them to the provided set of keys
function extractFromContent(content, keys) {
  const tPattern = /\bt\(\s*(['"`])((?:\\.|(?!\1).)*)\1\s*(?:,|\))/g;
  const nPattern = /\b_n\(\s*(['"`])((?:\\.|(?!\1).)*)\1\s*,\s*(['"`])((?:\\.|(?!\3).)*)\3\s*,/g;
  const snackbarPattern = /\bsnackbarLog(?:Long)?\(\s*(['"`])((?:\\.|(?!\1).)*)\1\s*(?:,|\))/g;
  const warningTitlePattern = /\bwarningDialog\(\s*(['"`])((?:\\.|(?!\1).)*)\1\s*,/g;
  const warningDialogPattern = /\bwarningDialog\(\s*(['"`])((?:\\.|(?!\1).)*)\1\s*,\s*(['"`])((?:\\.|(?!\3).)*)\3\s*(?:,|\))/g;
  const htmlPattern = /data-i18n\s*=\s*(['"])(.*?)\1/g;
  const placeholderPattern = /data-i18n-placeholder\s*=\s*(['"])(.*?)\1/g;

  let match = null;
  // Extract keys from t() function calls
  while ((match = tPattern.exec(content)) !== null) {
    const key = decodeString(match[2]);
    // Add the key to the set if it's not empty
    if (key) {
      keys.add(key);
    }
  }

  // Extract keys from n() function calls
  while ((match = nPattern.exec(content)) !== null) {
    const singular = decodeString(match[2]);
    const plural = decodeString(match[4]);
    // Add the singular to the set if it's not empty
    if (singular) {
      keys.add(singular);
    }
    // Add the plural to the set if it's not empty
    if (plural) {
      keys.add(plural);
    }
  }

  // Extract keys from snackbarLog() and snackbarLogLong() function calls
  while ((match = snackbarPattern.exec(content)) !== null) {
    const key = decodeString(match[2]);
    // Add the key to the set if it's not empty
    if (key) {
      keys.add(key);
    }
  }

  // Extract keys from warningDialog() function calls (title only)
  while ((match = warningTitlePattern.exec(content)) !== null) {
    const titleKey = decodeString(match[2]);
    // Add the title key to the set if it's not empty
    if (titleKey) {
      keys.add(titleKey);
    }
  }

  // Extract keys from warningDialog() function calls (title and message)
  while ((match = warningDialogPattern.exec(content)) !== null) {
    const titleKey = decodeString(match[2]);
    const messageKey = decodeString(match[4]);
    // Add the title key to the set if it's not empty
    if (titleKey) {
      keys.add(titleKey);
    }
    // Add the message key to the set if it's not empty
    if (messageKey) {
      keys.add(messageKey);
    }
  }

  // Extract keys from data-i18n attributes in HTML
  while ((match = htmlPattern.exec(content)) !== null) {
    const key = decodeString(match[2]);
    // Add the key to the set if it's not empty
    if (key) {
      keys.add(key);
    }
  }

  // Extract keys from data-i18n-placeholder attributes in HTML
  while ((match = placeholderPattern.exec(content)) !== null) {
    const key = decodeString(match[2]);
    // Add the key to the set if it's not empty
    if (key) {
      keys.add(key);
    }
  }
}

// Safely read a JSON file and return its contents as an object
function safeReadJson(filePath) {
  // If the file doesn't exist or contains invalid JSON, return an empty object
  if (!fs.existsSync(filePath)) {
    return {};
  }

  // Try to read and parse the JSON file, catching any errors that may occur
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch (error) {
    console.warn('%c[i18n-sync.js, safeReadJson]', 'color: orange;', `Invalid JSON in ${filePath}. Recreating file.`);
    return {};
  }
}

// Write an object to a JSON file with pretty formatting
function writeJson(filePath, data) {
  const content = `${JSON.stringify(data, null, 2)}\n`;
  fs.writeFileSync(filePath, content, 'utf8');
}

// Synchronize a locale JSON file with the source keys and dictionary
function syncLocale(locale, sourceKeys, sourceDict) {
  const localePath = path.join(LOCALES_DIR, `${locale}.json`);
  const previous = safeReadJson(localePath);
  const next = {};

  // Loop through each source key and populate the next dictionary with either the previous translation or the source key
  for (const key of sourceKeys) {
    // If the previous translation exists and is not empty, use it; otherwise, use the source key
    if (Object.prototype.hasOwnProperty.call(previous, key) && previous[key] !== '') {
      next[key] = previous[key];
    } else {
      next[key] = sourceDict[key];
    }
  }

  // Write the updated dictionary to the locale JSON file
  writeJson(localePath, next);
}

// Main function to orchestrate the i18n synchronization process
function main() {
  // Ensure the locales directory exists, creating it if necessary
  fs.mkdirSync(LOCALES_DIR, { recursive: true });

  // Collect all relevant files from the WASM_ROOT directory
  const files = [];
  walk(WASM_ROOT, files);
  files.sort();

  const keys = new Set();
  // Loop through each collected file and extract i18n keys from its content
  for (const file of files) {
    const content = fs.readFileSync(file, 'utf8');
    extractFromContent(content, keys);
  }

  const sortedKeys = Array.from(keys);
  const sourceDict = {};
  // Populate the source dictionary with the sorted keys, using the keys themselves as values
  for (const key of sortedKeys) {
    sourceDict[key] = key;
  }

  // Write the source dictionary to the source locale JSON file
  const sourcePath = path.join(LOCALES_DIR, `${SOURCE_LOCALE}.json`);
  writeJson(sourcePath, sourceDict);

  // Directly grab all JSON files in the locales directory (excluding the source locale)
  const allTargets = fs.readdirSync(LOCALES_DIR)
    .filter((file) => file.endsWith('.json'))
    .map((file) => file.replace('.json', ''))
    .filter((locale) => locale !== SOURCE_LOCALE)
    .sort();

  // Synchronize each target locale with the source keys and dictionary
  for (const locale of allTargets) {
    syncLocale(locale, sortedKeys, sourceDict);
  }

  console.log('%c[i18n-sync.js, main]', 'color: green;', `Updated ${path.relative(REPO_ROOT, sourcePath)} with ${sortedKeys.length} keys.`);
  // Check if there are any synchronized locales and log them
  if (allTargets.length > 0) {
    console.log('%c[i18n-sync.js, main]', 'color: green;', `Synchronized locales: ${allTargets.join(', ')}`);
  }
}

// Execute the main function to start the i18n synchronization process
main();
