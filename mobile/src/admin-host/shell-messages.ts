import { Linking } from 'react-native'
import { nativeConsentCallbackUrl } from '@nessie/schemas/team-interface'
import { CALL_JITSI_DOMAIN } from '../config'
import { runPageConsent } from '../lib/android-consent'
import { openShellExternalUrl } from '../lib/call-external-url'
import { openConnectorAuthorizationUrl } from '../lib/connector-authorization'
import { createNativeFileExporter, isFileExportMessage } from '../lib/native-file-export'
import { createNativeExportFile } from '../lib/native-file-storage'
import { getAppIcon, setAppIcon } from '../../modules/nessie-app-icon'
import { localDictation } from '../lib/local-dictation'
import { announce, hostWindow } from './browser/window'
import { answerDictation } from './dictation-messages'

type Dependencies = {
  /** The system browser finished an account consent and named this callback address. */
  consentReturned(callbackUrl: string): void
  reload(): void
  fault(error: unknown, kind: string): void
}

/** Where a consent that never opened returns to, so the screen that asked can say so. */
const failedConsent = (state: string): string =>
  `${nativeConsentCallbackUrl('nessie')}?error=native_auth_error&state=${encodeURIComponent(state)}`

/**
 * Answers the messages the controllers post to their WebView bridge. Each goes to the same native code as a
 * message from the page, with the same checks, and the answer comes back as the same window event.
 */
export const createShellMessages = ({ consentReturned, reload, fault }: Dependencies) => {
  const exporter = createNativeFileExporter(createNativeExportFile,
    result => announce('nessie:native-file-export-result', result))

  const changeIcon = async (icon: unknown): Promise<void> => {
    if (icon !== 'light' && icon !== 'dark') return
    try {
      await setAppIcon(icon)
    } catch (error) {
      fault(error, 'app-icon')
    }
    // The icon in effect, which is the old one when the system refused.
    hostWindow.__nessieNativeAppIcon = getAppIcon()
    announce('nessie:native-app-icon', hostWindow.__nessieNativeAppIcon)
  }

  const receive = (text: string): void => {
    const message = JSON.parse(text) as { type?: unknown } & Record<string, unknown>
    if (isFileExportMessage(message)) {
      void exporter.receive(message)
      return
    }
    switch (message.type) {
      case 'nessie:open-external':
        openShellExternalUrl(String(message.url), { jitsiDomain: CALL_JITSI_DOMAIN }, url => Linking.openURL(url))
        return
      case 'nessie:connector-authorization':
        void openConnectorAuthorizationUrl(String(message.authorizationUrl), url => Linking.openURL(url))
          .then(outcome => {
            const { requestId } = message
            if (typeof requestId === 'string') {
              announce('nessie:native-connector-authorization-result', { requestId, outcome })
            }
          })
        return
      case 'nessie:external-auth':
        void runPageConsent(JSON.stringify({ authorizeUrl: message.url, state: message.state }), 'nessie',
          (state, result) => consentReturned(result.callbackUrl || failedConsent(state)))
        return
      case 'nessie:app-icon':
        void changeIcon(message.icon)
        return
      case 'nessie:dictation':
        void answerDictation(message, localDictation).then(answer => announce('nessie:dictation-result', answer))
        return
      case 'nessie:full-refresh':
        reload()
        return
      default:
        fault(new Error(`A hosted Admin screen posted ${String(message.type)}, which nothing answers`), 'shell-message')
    }
  }

  return { receive, retire: exporter.retire }
}
