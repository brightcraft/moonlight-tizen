(function(global) {
  'use strict';

  const LANGUAGE_SETTING_KEY = 'languagePreference'; // Key used to persist the user's language preference
  const SOURCE_LOCALE = 'en-US'; // Default locale and fallback language used by the source strings

  // Locale files that can be selected explicitly or resolved from the device language
  const SUPPORTED_LOCALES = [
    'en-US', 'de-DE', 'es-ES', 'fr-FR',  'it-IT', 'pt-BR', 'sq-AL'
  ];

  // Human-readable labels shown in the language selection menu
  const LOCALE_LABELS = {
    'auto': 'Auto',
    'en-US': 'English',
    'de-DE': 'Deutsch',
    'es-ES': 'Español',
    'fr-FR': 'Français',
    'it-IT': 'Italiano',
    'pt-BR': 'Português (Brasil)',
    'sq-AL': 'Shqip',
  };

  // Runtime localization state, including loaded dictionaries and UI refresh callbacks
  const state = {
    localePreference: 'auto',
    effectiveLocale: SOURCE_LOCALE,
    dictionary: {},
    sourceDictionary: {},
    initialized: false,
    refreshCallbacks: [],
  };

  // Replace positional placeholders such as %1$s and %2$d with the supplied values
  function formatPositional(template, values) {
    // Leave the template unchanged when there is nothing to substitute
    if (!template || !values || !values.length) {
      return template;
    }

    // Placeholder indexes are one-based, so subtract one to access the matching array entry
    return template.replace(/%(\d+)\$[sd]/g, (match, index) => {
      // Convert missing or null arguments to an empty string before substitution
      const value = values[Number(index) - 1];
      return value === undefined || value === null ? '' : String(value);
    });
  }

  // Return a translated string, falling back to the source text and then the key itself
  function t(key, ...values) {
    // Prefer the active translation, while keeping untranslated strings usable
    const translated = state.dictionary[key];
    const source = state.sourceDictionary[key];
    const result = translated || source || key;
    return formatPositional(result, values);
  }

  // Select the singular or plural translation based on the supplied count
  function _n(singular, plural, count) {
    return count === 1 ? t(singular, count) : t(plural, count);
  }

  // Normalize a detected locale and map it to one of the supported locale files
  function normalizeDetectedLocale(rawLocale) {
    // Use the source locale when the detected value is missing or invalid
    if (!rawLocale || typeof rawLocale !== 'string') {
      return SOURCE_LOCALE;
    }

    // Accept underscore-separated locale tags by converting them to standard hyphenated form
    const locale = rawLocale.trim().replace(/_/g, '-');

    // Preserve an exact match when the full locale is supported
    if (SUPPORTED_LOCALES.includes(locale)) {
      return locale;
    }

    // If the region is unsupported, try matching the language portion alone
    const langPrefix = locale.split('-')[0];
    const match = SUPPORTED_LOCALES.find((supportedLocale) => supportedLocale.split('-')[0] === langPrefix);
    return match || SOURCE_LOCALE;
  }

  // Detect the preferred browser locale, falling back to the source locale when unavailable
  function detectLocaleFromNavigator() {
    const browserLocales = Array.isArray(navigator.languages) ? navigator.languages : [];
    const preferredBrowserLocale = browserLocales[0] || navigator.language || SOURCE_LOCALE;
    return normalizeDetectedLocale(preferredBrowserLocale);
  }

  // Detect the device locale through Tizen when available, otherwise use the browser locale
  function detectLocale() {
    return new Promise((resolve) => {
      // Navigator detection keeps locale selection working outside the Tizen runtime
      if (typeof tizen === 'undefined' || !tizen.systeminfo || typeof tizen.systeminfo.getPropertyValue !== 'function') {
        resolve(detectLocaleFromNavigator());
        return;
      }

      // Tizen's system information API may fail or throw, so retain a browser fallback
      try {
        tizen.systeminfo.getPropertyValue('LOCALE', (localeInfo) => {
          const languageRaw = localeInfo && localeInfo.language ? String(localeInfo.language).trim() : '';
          const countryRaw = localeInfo && localeInfo.country ? String(localeInfo.country).trim() : '';
          const language = languageRaw ? languageRaw.toLowerCase() : '';
          const country = countryRaw ? countryRaw.toUpperCase() : '';
          let locale = '';

          // Keep a complete language tag when Tizen already provides one; otherwise combine language and country
          if (language && /[-_]/.test(language)) {
            locale = language;
          } else if (language && country) {
            locale = `${language}-${country}`;
          } else {
            locale = language || country || '';
          }

          resolve(normalizeDetectedLocale(locale));
        }, () => {
          resolve(detectLocaleFromNavigator());
        });
      } catch (error) {
        console.error('%c[i18n.js, detectLocale]', 'color: red;', 'Failed to detect locale preference from navigator:', error);
        resolve(detectLocaleFromNavigator());
      }
    });
  }

  // Read the saved language preference from the application's settings store
  function readStoredPreference() {
    return new Promise((resolve) => {
      // The settings bridge may not be available in every runtime
      if (typeof window.getData === 'function') {
        try {
          window.getData(LANGUAGE_SETTING_KEY, (savedValue) => {
            // Extract the preference from the keyed settings-store response when present
            const storedPreference = savedValue && typeof savedValue[LANGUAGE_SETTING_KEY] === 'string'
              ? savedValue[LANGUAGE_SETTING_KEY]
              : '';
            resolve(storedPreference);
          });
          return;
        } catch (error) {
          console.error('%c[i18n.js, readStoredPreference]', 'color: red;', 'Failed to read language preference from settings store:', error);
        }
      }
      resolve('');
    });
  }

  // Persist the selected language preference, defaulting to automatic detection
  function writeStoredPreference(preference) {
    const value = preference || 'auto';

    // Save only when the application's settings bridge is available
    if (typeof window.storeData === 'function') {
      try {
        window.storeData(LANGUAGE_SETTING_KEY, value, null);
      } catch (error) {
        console.error('%c[i18n.js, writeStoredPreference]', 'color: red;', 'Failed to persist language preference in settings store:', error);
      }
    }
  }

  // Fetch and parse the JSON dictionary for the requested locale
  function loadLocaleFile(locale) {
    return fetch(`static/locales/${locale}.json`, { cache: 'no-store' }).then((response) => {
      // Treat unsuccessful HTTP responses as missing or unavailable locale files
      if (!response.ok) {
        throw new Error(`Locale file not found: ${locale}`);
      }
      return response.json();
    });
  }

  // Keep the document's language attribute in sync with the active locale
  function updateDocumentLanguage(locale) {
    document.documentElement.setAttribute('lang', locale || SOURCE_LOCALE);
  }

  // Refresh the visible labels of settings menus whose selected values are stored separately
  function updateLocalizedSelections() {
    const selectLanguage = document.getElementById('selectLanguage');
    // Update the language button label without changing its selected value
    if (selectLanguage) {
      const value = selectLanguage.getAttribute('data-value') || state.localePreference || 'auto';
      selectLanguage.textContent = LOCALE_LABELS[value] || LOCALE_LABELS.auto;
    }

    const selectResolution = document.getElementById('selectResolution');
    // Find the selected resolution item so its label can be translated
    if (selectResolution) {
      const selectedItem = document.querySelector(`.videoResolutionMenu li[data-value="${selectResolution.dataset.value}"]`);
      // Prefer the item's translation key, falling back to its current text
      if (selectedItem) {
        selectResolution.textContent = t(selectedItem.getAttribute('data-i18n') || selectedItem.textContent.trim());
      }
    }

    const selectFramerate = document.getElementById('selectFramerate');
    // Find the selected framerate item so its label can be translated
    if (selectFramerate) {
      const selectedItem = document.querySelector(`.videoFramerateMenu li[data-value="${selectFramerate.dataset.value}"]`);
      // Prefer the item's translation key, falling back to its current text
      if (selectedItem) {
        selectFramerate.textContent = t(selectedItem.getAttribute('data-i18n') || selectedItem.textContent.trim());
      }
    }

    const selectAudioBackend = document.getElementById('selectAudioBackend');
    // Find the selected audio backend item so its label can be translated
    if (selectAudioBackend) {
      const selectedItem = document.querySelector(`.audioBackendMenu li[data-value="${selectAudioBackend.dataset.value}"]`);
      // Prefer the item's translation key, falling back to its current text
      if (selectedItem) {
        selectAudioBackend.textContent = t(selectedItem.getAttribute('data-i18n') || selectedItem.textContent.trim());
      }
    }

    const selectAudioConfig = document.getElementById('selectAudioConfig');
    // Find the selected audio configuration item so its label can be translated
    if (selectAudioConfig) {
      const selectedItem = document.querySelector(`.audioConfigMenu li[data-value="${selectAudioConfig.dataset.value}"]`);
      // Prefer the item's translation key, falling back to its current text
      if (selectedItem) {
        selectAudioConfig.textContent = t(selectedItem.getAttribute('data-i18n') || selectedItem.textContent.trim());
      }
    }

    const selectCodec = document.getElementById('selectCodec');
    // Find the selected video codec item so its label can be translated
    if (selectCodec) {
      const selectedItem = document.querySelector(`.videoCodecMenu li[data-value="${selectCodec.dataset.value}"]`);
      // Prefer the item's translation key, falling back to its current text
      if (selectedItem) {
        selectCodec.textContent = t(selectedItem.getAttribute('data-i18n') || selectedItem.textContent.trim());
      }
    }
  }

  // Reapply translations to all localized elements and notify registered refresh callbacks
  function refreshUI() {
    // Translate elements whose visible text is identified by a data-i18n key
    document.querySelectorAll('[data-i18n]').forEach((element) => {
      const key = element.getAttribute('data-i18n');
      const param = element.getAttribute('data-param');

      // Skip elements without a usable translation key
      if (!key) {
        return;
      }

      element.textContent = param ? t(key, param) : t(key);
    });

    // Translate placeholder text separately from element content
    document.querySelectorAll('[data-i18n-placeholder]').forEach((element) => {
      const key = element.getAttribute('data-i18n-placeholder');

      // Skip elements without a usable translation key
      if (!key) {
        return;
      }

      element.setAttribute('placeholder', t(key));
    });

    // Refresh selected-value labels after translating the page content
    updateLocalizedSelections();
    state.refreshCallbacks.forEach((cb) => cb());
  }

  // Build the language menu from the supported locale labels and attach its selection handler
  function populateLanguageMenu(onSelect) {
    const menu = document.querySelector('ul.languageMenu');
    const button = document.getElementById('selectLanguage');

    // Nothing can be populated if the language menu is absent from the page
    if (!menu) {
      return;
    }

    // Build <li> items from LOCALE_LABELS
    Object.entries(LOCALE_LABELS).forEach(([value, label]) => {
      const li = document.createElement('li');
      li.className = 'mdl-menu__item';
      li.setAttribute('data-value', value);
      li.textContent = label;

      // Attach the handler only when a callback was supplied
      if (typeof onSelect === 'function') {
        li.addEventListener('click', onSelect);
      }

      menu.appendChild(li);
    });

    // Set the button text to match the current data-value
    if (button) {
      const currentValue = button.getAttribute('data-value') || 'auto';
      button.textContent = LOCALE_LABELS[currentValue] || LOCALE_LABELS['auto'];
    }
  }

  // Save the user's explicit preference before applying the corresponding locale
  function applyLanguagePreference(preference) {
    state.localePreference = preference || 'auto';
    writeStoredPreference(state.localePreference);
    return setLanguage(state.localePreference);
  }

  // Resolve the requested preference, load its dictionary, and refresh localized UI text
  function setLanguage(preference) {
    const selectedPreference = preference || state.localePreference || 'auto';
    const selectLanguage = document.getElementById('selectLanguage');

    // Keep the language selector's data value aligned with the requested preference
    if (selectLanguage) {
      selectLanguage.setAttribute('data-value', selectedPreference);
    }

    // Automatic mode detects the device locale; explicit choices are validated against supported locales
    const resolveLocalePromise = selectedPreference === 'auto'
      ? detectLocale()
      : Promise.resolve(SUPPORTED_LOCALES.includes(selectedPreference) ? selectedPreference : SOURCE_LOCALE);

    // If loading fails, restore the source dictionary so the interface remains usable
    return resolveLocalePromise.then((effectiveLocale) => loadLocaleFile(effectiveLocale).then((dict) => {
      state.effectiveLocale = effectiveLocale;
      state.dictionary = dict || {};
      updateDocumentLanguage(effectiveLocale);
      refreshUI();
      return effectiveLocale;
    })).catch((error) => {
      console.error('%c[i18n.js, setLanguage]', 'color: red;', 'Failed to load locale. Falling back to source locale.', error);
      state.effectiveLocale = SOURCE_LOCALE;
      state.dictionary = state.sourceDictionary;
      updateDocumentLanguage(SOURCE_LOCALE);
      refreshUI();
      return SOURCE_LOCALE;
    });
  }

  // Initialize localization once, loading the source dictionary before applying the saved preference
  function init() {
    // Reuse the active locale on subsequent initialization calls
    if (state.initialized) {
      return Promise.resolve(state.effectiveLocale);
    }

    // Restore the saved preference, then load source strings for translation fallbacks
    return readStoredPreference().then((storedPreference) => {
      const preference = storedPreference || 'auto';
      state.localePreference = preference;

      // Load the source dictionary first so missing translations can fall back to it
      return loadLocaleFile(SOURCE_LOCALE).then((sourceDict) => {
        state.sourceDictionary = sourceDict || {};
      }).catch(() => {
        state.sourceDictionary = {};
      }).then(() => setLanguage(preference)).then((effectiveLocale) => {
        state.initialized = true;
        return effectiveLocale;
      });
    });
  }

  // Expose localization controls and state accessors to the rest of the application
  global.i18n = {
    init,
    t,
    _n,
    refreshUI,
    setLanguage,
    applyLanguagePreference,
    populateLanguageMenu,
    getPreference: () => state.localePreference,
    getLocale: () => state.effectiveLocale,
    getSupportedLocales: () => SUPPORTED_LOCALES.slice(),
    onRefresh: (cb) => { state.refreshCallbacks.push(cb); },
  };

  global.t = t;
  global._n = _n;
  global.refreshUI = refreshUI;
})(window);
