const { getSentryExpoConfig } = require('@sentry/react-native/metro')

const withDictation = require('./metro-dictation')

const config = withDictation(getSentryExpoConfig(__dirname))
const previousTransformOptions = config.transformer?.getTransformOptions

// Defer module evaluation until first use so cold start and backgrounded shells
// do not instantiate unused screens, forms, or heavy libraries on the Hermes heap.
config.transformer = {
  ...config.transformer,
  getTransformOptions: async (...args) => {
    const base = previousTransformOptions ? await previousTransformOptions(...args) : {}
    return {
      ...base,
      transform: {
        ...base.transform,
        experimentalImportSupport: false,
        inlineRequires: true,
      },
    }
  },
}

module.exports = config
