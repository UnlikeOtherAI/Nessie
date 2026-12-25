// Nessie Family: the identity of the second app built from this project.
// Identity only (names, identifiers, artwork, colours, entry address); every
// capability stays shared with Nessie. See
// docs/plans/2026-11-17-family-teams/native-apps.md for the full table and
// what still has to be registered with Apple, Google, Firebase and UOA.
// The colours of `packages/family-ui/tokens/tokens.json` by day.
const PAPER = '#ffffff'
const INK = '#0f1217'

module.exports = {
  id: 'family',
  name: 'Nessie Family',
  slug: 'nessie-family',
  scheme: 'nessie-family',
  bundleIdentifier: 'works.nessie.family',
  androidPackage: 'works.nessie.family',
  // The family app's own iOS build number; the shared marketing version stays
  // mobile/app.json's. Build 25 was the first device install.
  iosBuildNumber: '28',
  // EAS project @unlikeotherai/nessie-family, created by `eas init`.
  easProjectId: 'e7c17896-1da4-4af8-8f39-49ae765c63fd',
  // Recorded now, applied with the link routing in tranche N7.
  associatedDomain: 'family.nessie.works',
  adminUrl: 'https://family.nessie.works/app',
  // The local admin dev server serves the family shell under the same path.
  devAdminPath: '/app',
  chrome: {
    paper: PAPER,
    ink: INK,
    muted: '#5b636f',
    accent: '#0a5ef0',
    accentStrong: '#0a5ef0',
  },
  icon: './assets/family/icon.png',
  adaptiveIcon: './assets/family/adaptive-icon.png',
  splashImage: './assets/family/splash-mark.png',
  splashImageWidth: 180,
  // Ignored client files from Firebase project nessie-509313; EAS passes them
  // as file environment variables, local builds read them beside this file.
  iosGoogleServicesFile: process.env.NESSIE_FAMILY_IOS_GOOGLE_SERVICES_PLIST
    ?? './variants/family/GoogleService-Info.plist',
  androidGoogleServicesFile: process.env.NESSIE_FAMILY_ANDROID_GOOGLE_SERVICES_JSON
    ?? './variants/family/google-services.json',
  // Family is published in English and Czech only.
  locales: {
    'en-GB': './variants/family/locales/en-GB.json',
    'en-US': './variants/family/locales/en-US.json',
    cs: './variants/family/locales/cs.json',
  },
}
