const { applyAppVariant, resolveAppVariant } = require('./variants')

// EAS supplies the ignored Firebase Apple client file as a file environment
// variable. Local native builds read the file from the mobile directory.
// NESSIE_APP_VARIANT=family builds Nessie Family from the same project; see
// variants/index.js and docs/plans/2026-11-17-family-teams/native-apps.md.
module.exports = ({ config }) => applyAppVariant({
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
}, resolveAppVariant())
