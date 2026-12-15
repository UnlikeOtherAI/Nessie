// Build-time shell configuration. The admin address is resolved per app
// variant in app-variant.ts.
const jitsiDomainOverride = process.env.EXPO_PUBLIC_JITSI_DOMAIN
const releaseChannelOverride = process.env.EXPO_PUBLIC_RELEASE_CHANNEL

export type ReleaseChannel = 'direct' | 'store'

// Store packages must never ask a person to side-load an APK. Treat an absent
// or malformed build-time value as `store`, so a newly added EAS profile fails
// closed until it explicitly opts in to direct distribution.
export const RELEASE_CHANNEL: ReleaseChannel = releaseChannelOverride === 'direct' ? 'direct' : 'store'

export const DIRECT_ANDROID_UPDATE_MANIFEST_URL =
  'https://build1.unlikeotherai.com/UnlikeOtherAI/Nessie/releases/latest/download/latest.json'

// This is build-time shell configuration, not data accepted from the hosted
// admin. Keep it aligned with NESSIE_JITSI_DOMAIN when a team self-hosts Jitsi.
export const CALL_JITSI_DOMAIN =
  jitsiDomainOverride && jitsiDomainOverride.length > 0
    ? jitsiDomainOverride
    : 'meet.jit.si'
