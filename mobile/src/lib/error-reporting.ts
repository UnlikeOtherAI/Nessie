import { getCrashlytics, recordError } from '@react-native-firebase/crashlytics'
import * as Sentry from '@sentry/react-native'

/** Handled native-shell failures retain their existing recovery flow. */
export const reportShellFailure = (error: Error, operation: string): void => {
  Sentry.captureException(error, { tags: { operation } })
  if (!__DEV__) recordError(getCrashlytics(), error)
}
