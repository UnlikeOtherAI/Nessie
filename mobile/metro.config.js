const { getSentryExpoConfig } = require('@sentry/react-native/metro')

const withDictation = require('./metro-dictation')

const config = withDictation(getSentryExpoConfig(__dirname))
const baseGetTransformOptions = config.transformer?.getTransformOptions

// Defer module initialization until first access so unused screens/services stay off the Hermes heap.
config.transformer = {
  ...config.transformer,
  getTransformOptions: async (entryPoints, options, getDependenciesOf) => {
    const base = baseGetTransformOptions
      ? await baseGetTransformOptions(entryPoints, options, getDependenciesOf)
      : {}
    return {
      ...base,
      transform: {
        ...base.transform,
        inlineRequires: true,
      },
    }
  },
}

module.exports = config
