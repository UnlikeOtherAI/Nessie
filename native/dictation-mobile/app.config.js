module.exports = {
  name: 'Nessie Dictation', slug: 'nessie-dictation', version: '0.1.0', scheme: 'nessie-dictation',
  icon: '../../mobile/assets/icon.png',
  ios: { bundleIdentifier: 'com.unlikeotherai.dictation', appleTeamId: '23B7GTLBN7', supportsTablet: true,
    infoPlist: { NSMicrophoneUsageDescription: 'Nessie Dictation transcribes English on this device.' } },
  android: { package: 'com.unlikeotherai.dictation', permissions: ['android.permission.RECORD_AUDIO'] },
  plugins: [['expo-build-properties', { ios: { deploymentTarget: '16.4' } }],
    '../../mobile/plugins/with-android-gradle-version',
    '../../mobile/plugins/with-android-release-signing',
    '../../mobile/plugins/with-dictation-keyboard',
    '../../mobile/plugins/with-dictation-history',
    '../../mobile/plugins/with-computer-keyboard'],
}
