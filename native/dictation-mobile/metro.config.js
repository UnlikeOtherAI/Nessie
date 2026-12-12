const { getDefaultConfig } = require('expo/metro-config')
const withDictation = require('../../mobile/metro-dictation')
module.exports = withDictation(getDefaultConfig(__dirname))
