import * as Sentry from '@sentry/react-native'
import * as Application from 'expo-application'
import { Platform, TurboModuleRegistry } from 'react-native'
import { createMobileBeforeSend, mobileSentryDsn, setMobileFaultSink } from './error-reporting'

// Crashlytics installs native handlers independently of its collection state.
// Treat uncertain Firebase initialization as native ownership as well.
const initCrashlytics = (): boolean => {
  if (Platform.OS !== 'ios' && Platform.OS !== 'android') return false
  try {
    if (!TurboModuleRegistry.get('NativeRNFBTurboCrashlytics')) return false
    const { getCrashlytics } = require('@react-native-firebase/crashlytics') as
      typeof import('@react-native-firebase/crashlytics')
    getCrashlytics()
  } catch {
    // The native Firebase handler can already be active if its JS setup fails.
  }
  return true
}

const crashlyticsOwnsNative = initCrashlytics()
const dsn = mobileSentryDsn(process.env.EXPO_PUBLIC_SENTRY_DSN)

if (dsn) {
  const version = Application.nativeApplicationVersion ?? ''
  const nativeBuild = Application.nativeBuildVersion ?? ''
  const build = /^\d{1,12}(?:\.\d{1,12}){0,2}$/.test(nativeBuild) ? nativeBuild : 'unknown'
  const release = /^\d+\.\d+\.\d+(?:-[a-z0-9.-]+)?$/i.test(version) ? version : 'unknown'
  const platform = Platform.OS === 'ios' || Platform.OS === 'android' || Platform.OS === 'web'
    ? Platform.OS
    : 'unknown'

  const environment = __DEV__ ? 'development' : 'production'
  const applicationId = Application.applicationId ?? ''
  const app = /^[a-z0-9]+(?:\.[a-z0-9]+)+$/i.test(applicationId) ? applicationId : 'nessie-mobile'
  const releaseId = app + '@' + release + '+' + build
  Sentry.init({
    dsn,
    release: releaseId,
    environment,
    enableNative: !crashlyticsOwnsNative && (platform === 'ios' || platform === 'android'),
    enableNativeCrashHandling: !crashlyticsOwnsNative && (platform === 'ios' || platform === 'android'),
    enableNdk: !crashlyticsOwnsNative,
    sendDefaultPii: false,
    tracesSampleRate: 0,
    replaysSessionSampleRate: 0,
    replaysOnErrorSampleRate: 0,
    maxBreadcrumbs: 0,
    enableAutoSessionTracking: false,
    enableCaptureFailedRequests: false,
    enableNativeNagger: false,
    enableAppHangTracking: false,
    enableWatchdogTerminationTracking: false,
    enableAutoPerformanceTracing: false,
    enableLogs: false,
    enableAppStartTracking: false,
    enableStallTracking: false,
    enableNativeFramesTracking: false,
    sendClientReports: false,
    tracePropagationTargets: [],
    beforeBreadcrumb: () => null,
    beforeSend: createMobileBeforeSend({ build, release: releaseId, environment, platform }),
  })
  setMobileFaultSink((code, error, status) => {
    const tags = { fault_code: code, ...(status && status >= 500 && status < 600 ? { status_class: '5xx' } : {}) }
    if (error instanceof Error) Sentry.captureException(error, { tags })
    else Sentry.captureEvent({ tags, exception: { values: [{ type: 'Error', value: code }] } })
  })
}
