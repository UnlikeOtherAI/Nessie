import '@react-native-firebase/crashlytics'
import * as Sentry from '@sentry/react-native'

if (process.env.EXPO_PUBLIC_SENTRY_DSN) {
  Sentry.init({
    dsn: process.env.EXPO_PUBLIC_SENTRY_DSN,
    enabled: !__DEV__,
    integrations: [Sentry.captureConsoleIntegration({ levels: ['error'] })],
  })
}
