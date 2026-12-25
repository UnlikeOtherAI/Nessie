import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { evaluateOrganizationTheme, type EvaluatedTheme } from '@nessie/schemas'
import { useUpdatePreferences } from '../../../../facades/auth/hooks'
import { useCurrentOrganization } from '../../../../facades/organization/hooks'
import { useThemeSettings } from '../../../../facades/organization/themes'
import { isLanguage, DEFAULT_LANGUAGE, type Language } from '../../../../i18n/languages'
import { attachedProductUsage } from '../../../../lib/product-usage'
import type { Theme } from '../../../../lib/theme-storage'
import { useAuthSession } from '../../../../providers/auth-session-context'
import { FocusModeContext } from '../../../../providers/FocusModeProvider'
import { FontScaleProvider } from '../../../../providers/FontScaleProvider'
import { LocalizationContext } from '../../../../providers/LocalizationProvider'
import { ProductUsageContext } from '../../../../providers/ProductUsageProvider'
import { resolveThemeChoice } from '../../../../providers/theme-resolution'
import { BUILT_IN_THEMES, ThemeContext, type ThemeContextValue } from '../../../../providers/ThemeProvider'
import { registerMutationErrorSink, ToastContext, type ToastInput } from '../../../../providers/ToastProvider'
import type { AdminHostServices } from './contract'
import { useLatest } from './useLatest'

const refuseLanguage = (language: Language): never => {
  throw new Error(`The language (${language}) is chosen in the native account menu, not in a hosted Admin screen`)
}

/** What the web shell's preference providers answer, from the native session's record. */
export function HostPreferences({ language, services, children }: {
  language: string; services: AdminHostServices; children: ReactNode
}) {
  const localization = useMemo(() => ({
    language: isLanguage(language) ? language : DEFAULT_LANGUAGE, setLanguage: refuseLanguage,
  }), [language])
  return (
    <LocalizationContext.Provider value={localization}>
      <FontScaleProvider>
        <ThemeContext.Provider value={useHostTheme()}>
          <FocusModeContext.Provider value={useHostFocusMode()}>
            <ProductUsageContext.Provider value={attachedProductUsage()}>
              <ToastContext.Provider value={useHostNotices(services)}>{children}</ToastContext.Provider>
            </ProductUsageContext.Provider>
          </FocusModeContext.Provider>
        </ThemeContext.Provider>
      </FontScaleProvider>
    </LocalizationContext.Provider>
  )
}

/** The palette is painted by the native shell. The screens only read and save the choice. */
function useHostTheme(): ThemeContextValue {
  const { me } = useAuthSession()
  const { mutate: update } = useUpdatePreferences()
  const { data: organization } = useCurrentOrganization()
  const { data: settings } = useThemeSettings()
  const [preview, setPreview] = useState<EvaluatedTheme | null>(null)
  const authored = organization?.theme
  const saved = useMemo(() => authored ? evaluateOrganizationTheme(authored) : null, [authored])
  const serverChoice = me?.user.preferences?.theme
  return useMemo(() => {
    const { applied, choice } = resolveThemeChoice({
      availableCustomThemes: settings?.themes.map(theme => `custom:${theme.id}`) ?? [],
      defaultChoice: settings?.effectiveDefault,
      localChoice: null,
      organizationHasTheme: preview !== null || saved !== null,
      serverChoice,
      signedIn: true,
      systemDark: window.matchMedia('(prefers-color-scheme: dark)').matches,
    })
    const custom = settings?.themes.map(theme => ({ id: `custom:${theme.id}` as Theme, custom: theme })) ?? []
    const builtIn = saved ? [{ id: 'organization' as const }, ...BUILT_IN_THEMES] : BUILT_IN_THEMES
    return {
      brand: preview ? null : custom.find(theme => theme.id === applied)?.custom ?? null,
      followsDefault: serverChoice === 'team-default' || serverChoice === undefined,
      organizationTheme: preview ?? saved,
      setPreview,
      setTheme: theme => update({ theme }),
      signInTheme: 'daylight',
      theme: choice,
      themes: [...custom, ...builtIn],
    }
  }, [preview, saved, serverChoice, settings, update])
}

function useHostFocusMode() {
  const { me } = useAuthSession()
  const { isPending, mutate, variables } = useUpdatePreferences()
  const saved = me?.user.preferences?.focusModeEnabled ?? false
  const enabled = isPending ? variables?.focusModeEnabled ?? saved : saved
  return useMemo(() => {
    const setFocusModeEnabled = (next: boolean) => mutate({ focusModeEnabled: next })
    return { focusModeEnabled: enabled, setFocusModeEnabled,
      toggleFocusMode: () => setFocusModeEnabled(!enabled), updating: isPending }
  }, [enabled, isPending, mutate])
}

function useHostNotices(services: AdminHostServices) {
  const { t } = useTranslation('common')
  const shell = useLatest(services)
  const pushToast = useCallback(({ title, body, actionLabel, onOpen }: ToastInput) => {
    shell().notice({ title, body, ...(onOpen ? { open: onOpen, ...(actionLabel ? { actionLabel } : {}) } : {}) })
  }, [shell])
  useEffect(() => {
    registerMutationErrorSink(body => pushToast({ body, title: t('toast.errorTitle') }))
    return () => registerMutationErrorSink(null)
  }, [pushToast, t])
  return useMemo(() => ({ pushToast }), [pushToast])
}
