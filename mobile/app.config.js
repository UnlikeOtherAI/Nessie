// EAS supplies the ignored Firebase Apple client file as a file environment
// variable. Local native builds read the file from the mobile directory.
module.exports = ({ config }) => ({
  ...config,
  ios: {
    ...config.ios,
    googleServicesFile: process.env.NESSIE_IOS_GOOGLE_SERVICES_PLIST ?? './GoogleService-Info.plist',
  },
})
