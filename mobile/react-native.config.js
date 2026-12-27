// The Expo Podfile mod owns the local NessieUI pod for NessieChat.
// On Android, iOS-only UI packages and unused sherpa-onnx RN/downloader wrappers
// stay out of autolinking so they never load native libraries or DEX at startup.
module.exports = {
  dependencies: {
    '@nessie/mobile-ui': { platforms: { ios: null } },
    '@sentry/react-native': { platforms: { android: null } },
    'react-native-bottom-tabs': { platforms: { android: null } },
    'react-native-svg': { platforms: { android: null } },
    'react-native-sherpa-onnx': { platforms: { android: null } },
    '@dr.pogodin/react-native-fs': { platforms: { android: null } },
    '@kesha-antonov/react-native-background-downloader': { platforms: { android: null } },
  },
}
