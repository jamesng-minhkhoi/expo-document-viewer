/**
 * Expo config plugin for expo-document-viewer.
 * Ensures Android compileSdkVersion >= 36, minSdkVersion >= 28 (required by
 * androidx.pdf:pdf-viewer:1.0.0-beta01 aar-metadata.properties), and compileSdkExtension >= 19.
 */
const REQUIRED_COMPILE_SDK = 36;
const REQUIRED_MIN_SDK = 28;
const REQUIRED_COMPILE_SDK_EXTENSION = 19;

function withExpoDocumentViewer(config, options = {}) {
  const minSdk = options.minSdkVersion ?? REQUIRED_MIN_SDK;
  if (minSdk < REQUIRED_MIN_SDK) {
    throw new Error(
      `expo-document-viewer requires Android minSdkVersion >= ${REQUIRED_MIN_SDK} (got ${minSdk}). ` +
        `See docs/sdd.md section 7.7.`
    );
  }

  let withGradleProperties;
  try {
    ({ withGradleProperties } = require('expo/config-plugins'));
  } catch {
    return config;
  }

  return withGradleProperties(config, (cfg) => {
    const props = cfg.modResults;
    const upsert = (key, value) => {
      const idx = props.findIndex((p) => p.type === 'property' && p.key === key);
      const entry = { type: 'property', key, value: String(value) };
      if (idx >= 0) {
        props[idx] = entry;
      } else {
        props.push(entry);
      }
    };
    upsert('android.compileSdkVersion', REQUIRED_COMPILE_SDK);
    upsert('android.minSdkVersion', minSdk);
    upsert('expo.documentViewer.compileSdkExtension', REQUIRED_COMPILE_SDK_EXTENSION);
    return cfg;
  });
}

withExpoDocumentViewer.REQUIRED_COMPILE_SDK = REQUIRED_COMPILE_SDK;
withExpoDocumentViewer.REQUIRED_MIN_SDK = REQUIRED_MIN_SDK;
withExpoDocumentViewer.REQUIRED_COMPILE_SDK_EXTENSION = REQUIRED_COMPILE_SDK_EXTENSION;

module.exports = withExpoDocumentViewer;
