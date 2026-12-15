// EAS supplies the ignored Firebase Apple client file as a file environment
// variable. Local native builds read the file from the mobile directory.
module.exports = ({ config }) => ({
  ...config,
  plugins: [
    ...(config.plugins ?? []),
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
    googleServicesFile: process.env.NESSIE_IOS_GOOGLE_SERVICES_PLIST ?? './GoogleService-Info.plist',
  },
})
