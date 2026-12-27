const { applyAppVariant, resolveAppVariant } = require('./variants')
const { hostedLinks } = require('./variants/hosted-links')

// EAS supplies the ignored Firebase Apple client file as a file environment
// variable. Local native builds read the file from the mobile directory.
// NESSIE_APP_VARIANT=family builds Nessie Family from the same project; see
// variants/index.js and docs/plans/2026-11-17-family-teams/native-apps.md.
module.exports = ({ config }) => {
  const variant = resolveAppVariant()
  const app = applyAppVariant({
    ...config,
    plugins: [
      ...config.plugins,
      './plugins/with-nessie-ui',
      './plugins/with-dictation-keyboard',
      './plugins/with-live-progress',
      './plugins/with-dictation-history',
      './plugins/with-computer-keyboard',
      './plugins/with-android-memory-optimization',
      ...(process.env.SENTRY_ORG && process.env.SENTRY_PROJECT
        ? [['@sentry/react-native/expo', {
          organization: process.env.SENTRY_ORG,
          project: process.env.SENTRY_PROJECT,
          disableAutoUpload: !process.env.SENTRY_AUTH_TOKEN,
          useNativeInit: false,
        }]]
        : []),
    ],
    ios: {
      ...config.ios,
      ...(process.env.NESSIE_HIDE_DEV_MENU_BUTTON === '1' ? {
        infoPlist: { ...config.ios?.infoPlist, EXDevMenuShowFloatingActionButton: false },
      } : {}),
      googleServicesFile: process.env.NESSIE_IOS_GOOGLE_SERVICES_PLIST ?? './GoogleService-Info.plist',
    },
  }, variant)
  const links = hostedLinks(variant?.id === 'family')
  return {
    ...app,
    ios: { ...app.ios, associatedDomains: links.associatedDomains },
    android: { ...app.android, intentFilters: [...(app.android.intentFilters ?? []), ...links.intentFilters] },
  }
}
