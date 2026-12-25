const { getSentryExpoConfig } = require('@sentry/react-native/metro')

const withAdmin = require('./metro-admin')
const withDictation = require('./metro-dictation')

module.exports = withDictation(withAdmin(getSentryExpoConfig(__dirname)))
