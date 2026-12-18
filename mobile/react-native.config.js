// Android presents admitted chat routes using Fragment transactions.
// The iPhone renderer already owns its UIKit navigation controller.
// The Expo Podfile mod owns the local NessieUI pod for NessieChat.
module.exports = {
  dependencies: {
    'react-native-screens': { platforms: { ios: null } },
    '@nessie/mobile-ui': { platforms: { ios: null } },
  },
}
