import '@react-native-firebase/analytics'
import '@react-native-firebase/crashlytics'
import * as Sentry from '@sentry/react-native'
import { captureConsoleIntegration } from '@sentry/core'

if (process.env.EXPO_PUBLIC_SENTRY_DSN) {
  Sentry.init({
    dsn: process.env.EXPO_PUBLIC_SENTRY_DSN,
    environment: process.env.EXPO_PUBLIC_SENTRY_ENVIRONMENT,
    enabled: !__DEV__,
    integrations: [captureConsoleIntegration({ levels: ['error'] })],
  })
}
