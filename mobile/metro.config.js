const { getSentryExpoConfig } = require('@sentry/react-native/metro')

const withDictation = require('./metro-dictation')

module.exports = withDictation(getSentryExpoConfig(__dirname))
