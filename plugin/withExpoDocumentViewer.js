/**
 * Expo config plugin for expo-document-viewer.
 * Raises Android compileSdkVersion to 36 if the app pins a lower one (otherwise Expo's default stays),
 * and ensures minSdkVersion >= 28 (required by
 * androidx.pdf:pdf-viewer:1.0.0-beta01 aar-metadata.properties), and compileSdkExtension >= 19.
 */
const REQUIRED_COMPILE_SDK = 36;
const REQUIRED_MIN_SDK = 28;
const REQUIRED_COMPILE_SDK_EXTENSION = 19;

function withExpoDocumentViewer(config, options = {}) {
  const minSdk = options.minSdkVersion ?? REQUIRED_MIN_SDK;
  const compileSdk = options.compileSdkVersion;
  if (compileSdk !== undefined && compileSdk < REQUIRED_COMPILE_SDK) {
    throw new Error(
      `expo-document-viewer requires Android compileSdkVersion >= ${REQUIRED_COMPILE_SDK} (got ${compileSdk}).`
    );
  }
  if (minSdk < REQUIRED_MIN_SDK) {
    throw new Error(
      `expo-document-viewer requires Android minSdkVersion >= ${REQUIRED_MIN_SDK} (got ${minSdk}). ` +
        `See docs/sdd.md section 7.7.`
    );
  }

  let withGradleProperties;
  let withProjectBuildGradle;
  try {
    ({ withGradleProperties, withProjectBuildGradle } = require('expo/config-plugins'));
  } catch {
    return config;
  }

  config = withGradleProperties(config, (cfg) => {
    const props = cfg.modResults;
    const upsertMin = (key, minValue) => {
      const idx = props.findIndex((p) => p.type === 'property' && p.key === key);
      const current = idx >= 0 ? Number(props[idx].value) : NaN;
      if (Number.isFinite(current) && current >= minValue) return;
      const entry = { type: 'property', key, value: String(minValue) };
      if (idx >= 0) {
        props[idx] = entry;
      } else {
        props.push(entry);
      }
    };
    const upsert = (key, value) => {
      const idx = props.findIndex((p) => p.type === 'property' && p.key === key);
      const entry = { type: 'property', key, value: String(value) };
      if (idx >= 0) {
        props[idx] = entry;
      } else {
        props.push(entry);
      }
    };
    // Without a pinned version Expo picks one that its own modules need, so don't write one that could be lower.
    const pinned = props.some((p) => p.type === 'property' && p.key === 'android.compileSdkVersion');
    if (compileSdk !== undefined || pinned) {
      upsertMin('android.compileSdkVersion', compileSdk ?? REQUIRED_COMPILE_SDK);
    }
    upsertMin('android.minSdkVersion', minSdk);
    upsert('expo.documentViewer.compileSdkExtension', REQUIRED_COMPILE_SDK_EXTENSION);
    return cfg;
  });

  // androidx.pdf:1.0.0-beta01 requires compileSdkExtension >= 19 on all dependent modules/apps.
  return withProjectBuildGradle(config, (cfg) => {
    const marker = 'expo.documentViewer.compileSdkExtension';
    if (!cfg.modResults.contents.includes(marker)) {
      // Set after each project is evaluated: a later `compileSdk` assignment (Expo's own modules do this)
      // would otherwise reset the extension level that androidx.pdf needs.
      const snippet = `// Added by expo-document-viewer config plugin (${marker})
subprojects { sub ->
  def raiseExtension = {
    def androidExt = sub.extensions.findByName('android')
    if (androidExt != null && androidExt.hasProperty('compileSdkExtension')) {
      androidExt.compileSdkExtension = Math.max(androidExt.compileSdkExtension ?: 0, ${REQUIRED_COMPILE_SDK_EXTENSION})
    }
  }
  if (sub.state.executed) {
    raiseExtension()
  } else {
    sub.afterEvaluate { raiseExtension() }
  }
}

`;
      const anchor = 'apply plugin: "expo-root-project"';
      if (cfg.modResults.contents.includes(anchor)) {
        cfg.modResults.contents = cfg.modResults.contents.replace(anchor, snippet + anchor);
      } else {
        cfg.modResults.contents += '\n' + snippet;
      }
    }
    return cfg;
  });
}

withExpoDocumentViewer.REQUIRED_COMPILE_SDK = REQUIRED_COMPILE_SDK;
withExpoDocumentViewer.REQUIRED_MIN_SDK = REQUIRED_MIN_SDK;
withExpoDocumentViewer.REQUIRED_COMPILE_SDK_EXTENSION = REQUIRED_COMPILE_SDK_EXTENSION;

module.exports = withExpoDocumentViewer;
