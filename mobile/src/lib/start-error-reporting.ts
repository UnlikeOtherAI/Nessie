import * as Application from 'expo-application'
import { Platform } from 'react-native'
import { createMobileBeforeSend, mobileDistPattern, mobileSentryDsn, setMobileFaultSink } from './error-reporting'

const dsn = process.env.EXPO_PUBLIC_SENTRY_DSN
  ? mobileSentryDsn(process.env.EXPO_PUBLIC_SENTRY_DSN)
  : undefined

export const isSentryEnabled = Boolean(dsn)

if (process.env.EXPO_PUBLIC_SENTRY_DSN && dsn) {
  const Sentry = require('@sentry/react-native') as typeof import('@sentry/react-native')
  const version = Application.nativeApplicationVersion ?? ''
  const nativeBuild = Application.nativeBuildVersion ?? ''
  const build = mobileDistPattern.test(nativeBuild) ? nativeBuild : 'unknown'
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
    enabled: !__DEV__,
    release: releaseId,
    dist: build,
    environment,
    enableNative: false,
    enableNativeCrashHandling: false,
    enableNdk: false,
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
  setMobileFaultSink((code, error) => {
    const tags = { fault_code: code }
    if (error instanceof Error) Sentry.captureException(error, { tags })
    else Sentry.captureEvent({ tags, exception: { values: [{ type: 'Error', value: code }] } })
  })
}
