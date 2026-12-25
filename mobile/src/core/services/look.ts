import { evaluateOrganizationTheme, OrganizationThemeSchema } from '@nessie/schemas/organization-theme'
import { Appearance, Platform } from 'react-native'
import { fieldsOf } from '../navigation/read'
import { ThemeWatch } from '../theme/service'

/** The theme of this device. */
export const deviceTheme = (app: 'nessie' | 'family', report: (error: unknown) => void): ThemeWatch =>
  new ThemeWatch({
    app, report,
    platform: Platform.OS === 'android' ? 'android' : 'ios',
    dark: () => Appearance.getColorScheme() === 'dark',
    onDark: listener => {
      const subscription = Appearance.addChangeListener(listener)
      return () => { subscription.remove() }
    },
    evaluate: theme => Object.keys(fieldsOf(theme)).length === 0
      ? null : evaluateOrganizationTheme(OrganizationThemeSchema.parse(theme)),
  })
