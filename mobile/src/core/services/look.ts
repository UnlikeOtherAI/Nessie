import { evaluateOrganizationTheme, OrganizationThemeSchema } from '@nessie/schemas/organization-theme'
import { Appearance, Platform } from 'react-native'
import { getChatModule } from '../../../modules/nessie-chat/platform'
import { fieldsOf } from '../navigation/read'
import { ThemeWatch } from '../theme/service'

/** The theme of this device. */
export const deviceTheme = (app: 'nessie' | 'family', report: (error: unknown) => void): ThemeWatch =>
  new ThemeWatch({
    app, report,
    platform: Platform.OS === 'android' ? 'android' : 'ios',
    dark: () => getChatModule()?.readSystemDark?.() ?? Appearance.getColorScheme() === 'dark',
    onDark: listener => {
      const subscriptions = [
        Appearance.addChangeListener(listener),
        ...(Platform.OS === 'ios' ? [getChatModule()?.addListener('onSystemAppearance', listener)] : []),
      ]
      return () => { for (const subscription of subscriptions) subscription?.remove() }
    },
    evaluate: theme => Object.keys(fieldsOf(theme)).length === 0
      ? null : evaluateOrganizationTheme(OrganizationThemeSchema.parse(theme)),
  })
