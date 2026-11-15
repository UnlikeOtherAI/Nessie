// EAS supplies the ignored Firebase Apple client file as a file environment
// variable. Local native builds read the file from the mobile directory.
module.exports = ({ config }) => ({
  ...config,
  plugins: [
    ...config.plugins,
    './plugins/with-dictation-keyboard',
    './plugins/with-dictation-history',
    './plugins/with-computer-keyboard',
    ['@sentry/react-native/expo', {
      organization: process.env.SENTRY_ORG,
      project: process.env.SENTRY_PROJECT,
    }],
  ],
  ios: {
    ...config.ios,
    googleServicesFile: process.env.NESSIE_IOS_GOOGLE_SERVICES_PLIST ?? './GoogleService-Info.plist',
  },
})
