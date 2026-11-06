// EAS supplies the ignored Firebase Apple client file as a file environment
// variable. Local native builds read the file from the mobile directory.
module.exports = ({ config }) => ({
  ...config,
  ios: {
    ...config.ios,
    // The persistent WebView stays on this build's configured admin; OAuth and
    // external links already use the system browser. App-bound domains enable
    // service workers in iOS WKWebView without a browser-only entitlement.
    infoPlist: {
      ...config.ios.infoPlist,
      WKAppBoundDomains: [...new Set(['app.nessie.works',
        new URL(process.env.EXPO_PUBLIC_ADMIN_URL || 'http://192.168.1.229:5455').hostname])],
    },
    googleServicesFile: process.env.NESSIE_IOS_GOOGLE_SERVICES_PLIST ?? './GoogleService-Info.plist',
  },
})
