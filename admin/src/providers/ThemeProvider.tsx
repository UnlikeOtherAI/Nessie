import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type PropsWithChildren,
  type ReactNode,
} from 'react'
import {
  evaluateOrganizationTheme,
  organizationThemeCss,
  type EvaluatedTheme,
  customThemeCss, type UploadedTheme,
} from '@nessie/schemas'
import { useUpdatePreferences } from '../facades/auth/hooks'
import { useCurrentOrganization } from '../facades/organization/hooks'
import { useThemeSettings } from '../facades/organization/themes'
import { useAuthSession } from './AuthSessionProvider'
import { DEFAULT_THEME, resolveThemeChoice } from './theme-resolution'
import { useTenantHost } from '../facades/team/tenant-host'
import { selectedTeamInterface } from '../facades/team/interface'
import { writeOrganizationStyle } from '../lib/organization-theme-style'
import {
  forgetLegacyTheme,
  readPendingThemeChoice,
  writePendingThemeChoice,
  writeAppliedTheme,
  writeOrganizationThemeCss,
  writeThemeChoice,
  type SignInTheme,
  type Theme,
} from '../lib/theme-storage'

const SYSTEM_THEME_QUERY = '(prefers-color-scheme: dark)'

export type { AppliedTheme } from './theme-resolution'
export type { Theme } from '../lib/theme-storage'

/**
 * The theme ids UnlikeOtherAI's hosted sign-in page understands
 * (`SsoThemeSchema`, `api/src/contracts/auth.ts`). `organization` is ours
 * alone: that page has no access to a tenant's palette, and before sign-in
 * there is no tenant to ask.
 */

type ThemeOption = {
  id: Theme
  custom?: UploadedTheme
}

type ThemeContextValue = {
  brand: UploadedTheme | null
  /** The palette in force, when an organisation theme is applied or previewed. */
  organizationTheme: EvaluatedTheme | null
  /**
   * Paint a draft palette on the real shell. The organisation Appearance page
   * is the only caller; `null` restores the resolved state. A preview never
   * touches the account's choice or the first-paint cache.
   */
  setPreview: (evaluated: EvaluatedTheme | null) => void
  setTheme: (theme: Theme) => void
  signInTheme: SignInTheme
  theme: Theme
  themes: readonly ThemeOption[]
  followsDefault: boolean
}

const BUILT_IN_THEMES = [
  {
    id: 'nessie',
  },
  {
    id: 'sandstone',
  },
  {
    id: 'nebula',
  },
  {
    id: 'midnight',
  },
  {
    id: 'daylight',
  },
  {
    id: 'blckwhte',
  },
  {
    id: 'forest',
  },
  {
    id: 'ocean',
  },
  {
    id: 'sunset',
  },
  {
    id: 'rose',
  },
  {
    id: 'graphite',
  },
  {
    id: 'contrast',
  },
  {
    id: 'system',
  },
] as const satisfies readonly ThemeOption[]

const ThemeContext = createContext<ThemeContextValue | null>(null)

const systemPrefersDark = (mediaQuery?: MediaQueryList): boolean => {
  if (mediaQuery) return mediaQuery.matches
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false
  return window.matchMedia(SYSTEM_THEME_QUERY).matches
}

export const ThemeProvider = ({ children, renderPending }: PropsWithChildren<{
  renderPending?: (state: { error: boolean; onRetry: () => void }) => ReactNode
}>) => {
  const { me, sessionState, startupSettled } = useAuthSession()
  const { mutate: updatePreferences } = useUpdatePreferences()
  const organizationQuery = useCurrentOrganization()
  const { data: organization, isPending: organizationPending } = organizationQuery
  const themesQuery = useThemeSettings()
  const { data: themeSettings, isLoading: themesLoading } = themesQuery
  // On a tenant hostname the organisation is known before anybody signs in, so
  // the palette is too. Everywhere else this resolves to nothing and the rest
  // of this file behaves exactly as it did.
  const { data: tenantHost, isLoading: tenantHostLoading } = useTenantHost()
  const serverChoice = me?.user.preferences?.theme
  // Which shell the selected team uses. It is part of the session, so it is
  // painted with the theme and never after content has mounted.
  const shell = selectedTeamInterface(me)
  const [localChoice, setLocalChoice] = useState<Theme | null>(() => readPendingThemeChoice())
  const [pendingChoice, setPendingChoice] = useState<{ choice: Theme; owner: string | null } | null>(() => {
    const choice = readPendingThemeChoice()
    return choice ? { choice, owner: null } : null
  })
  const scope = JSON.stringify([sessionState, me?.user.id, me?.context.organizationId, me?.context.teamId])
  const [paintedScope, setPaintedScope] = useState<string | null>(null)
  const [preview, setPreview] = useState<EvaluatedTheme | null>(null)
  const [systemDark, setSystemDark] = useState<boolean>(() => systemPrefersDark())

  useEffect(() => {
    forgetLegacyTheme()
  }, [])

  // The organisation's saved palette. `undefined` (still loading) is a
  // different answer from `null` (there is none): treating the first as the
  // second would repaint Sandstone for one round-trip on every warm load.
  //
  // The session's own organisation wins where there is one: somebody signed in
  // is looking at the tenant they are actually in, which a hostname can only
  // suggest. The hostname's palette is what paints before that exists.
  const tenantTheme = tenantHost?.kind ? tenantHost.organisation.theme : null
  const signedIn = sessionState === 'authenticated'
  // Live startup appearance carried on the reconciled `/api/auth/me` or `/api/auth/refresh`
  // response lets ThemeProvider paint on the first round-trip while `/api/themes` and
  // `/api/organizations/current` still hydrate in the background. Never read before settlement.
  const startupAppearance = signedIn && startupSettled !== false ? me?.startupAppearance : undefined
  const savedTheme = organization !== undefined
    ? (organization?.theme ?? tenantTheme)
    : startupAppearance !== undefined
      ? (startupAppearance.organizationTheme ?? tenantTheme)
      : tenantTheme
  const savedEvaluated = useMemo(
    () => (savedTheme ? evaluateOrganizationTheme(savedTheme) : null),
    [savedTheme],
  )
  const accountChoice = pendingChoice && (pendingChoice.owner === null || pendingChoice.owner === me?.user.id)
    ? pendingChoice.choice : null
  const requestedChoice = signedIn ? serverChoice ?? accountChoice : localChoice
  const catalogRequired = requestedChoice === null || requestedChoice === undefined
    || requestedChoice === 'team-default' || requestedChoice.startsWith('custom:')
  const organizationHasTheme = preview !== null || savedEvaluated !== null
  const effectiveDefaultChoice = themeSettings?.effectiveDefault ?? startupAppearance?.effectiveDefault
  const availableCustomThemes = themeSettings
    ? themeSettings.themes.map((theme) => `custom:${theme.id}`)
    : startupAppearance?.activeCustomTheme
      ? [`custom:${startupAppearance.activeCustomTheme.id}`]
      : []

  const { applied, choice } = resolveThemeChoice({
    localChoice: signedIn ? accountChoice : localChoice,
    organizationHasTheme,
    serverChoice,
    signedIn,
    systemDark,
    ...(signedIn ? { defaultChoice: effectiveDefaultChoice, availableCustomThemes } : {}),
  })

  const organizationRequired = signedIn && choice === 'organization'
  const organizationResolved = organization !== undefined || startupAppearance !== undefined
  const catalogResolved = Boolean(themeSettings) || startupAppearance !== undefined
  const appearanceError = (signedIn && catalogRequired && !catalogResolved && themesQuery.isError)
    || (organizationRequired && !organizationResolved && organizationQuery.isError)
  // Hold the first-paint palette only while a palette may still arrive. On the
  // canonical origin, signed out, there is none to wait for — the sign-in
  // screen is instance state, not tenant state (§4.3) — so the block is
  // cleared rather than held. A tenant hostname is the carve-out that rule's
  // own reasoning implies: the address names the organisation, so there IS one
  // to wait for, and it reaches nobody else's login.
  const awaitingOrganization = startupSettled === false || sessionState === 'loading'
    || (organizationRequired && !organizationResolved
      && (organizationPending || (organization === undefined && organizationQuery.isError)))
    // A tenant address has a palette on the way even with no session, so hold
    // the first paint for it rather than flashing Sandstone and repainting.
    || tenantHostLoading

  const customTheme = themeSettings?.themes.find((theme) => `custom:${theme.id}` === applied)
    ?? (startupAppearance?.activeCustomTheme && `custom:${startupAppearance.activeCustomTheme.id}` === applied
      ? startupAppearance.activeCustomTheme : undefined)

  const effective = preview ?? savedEvaluated

  const appearancePending = (awaitingOrganization
    || (signedIn && catalogRequired && (!catalogResolved || (themesLoading && !startupAppearance))))
    && preview === null
  useLayoutEffect(() => {
    if (typeof document === 'undefined') return

    if (appearancePending) {
      if (paintedScope !== scope) document.documentElement.dataset.appearance = 'pending'
      return
    }

    const css = customTheme ? customThemeCss(customTheme) : effective ? organizationThemeCss(effective) : null
    writeOrganizationStyle(css)
    // The cache is the SAVED palette, never the draft: a preview is this
    // screen's, and a reload must come back to what the organisation actually
    // has. Written independently of the preview so that saving and reloading
    // without leaving the page still paints from cache.
    const cachedCss = customTheme ? customThemeCss(customTheme)
      : savedEvaluated ? organizationThemeCss(savedEvaluated) : null
    writeOrganizationThemeCss(cachedCss)

    document.documentElement.dataset.theme = applied
    document.documentElement.dataset.shell = shell
    writeAppliedTheme(applied)
    document.documentElement.dataset.appearance = 'ready'
    setPaintedScope(scope)
  }, [applied, appearancePending, effective, savedEvaluated, customTheme, scope, paintedScope, shell])

  useEffect(() => {
    if (choice !== 'system' || typeof window === 'undefined') return undefined
    if (typeof window.matchMedia !== 'function') return undefined

    const mediaQuery = window.matchMedia(SYSTEM_THEME_QUERY)
    const sync = (): void => setSystemDark(mediaQuery.matches)
    sync()
    mediaQuery.addEventListener('change', sync)
    return () => mediaQuery.removeEventListener('change', sync)
  }, [choice])

  // Transfer only a newly staged anonymous pick, never a previous account's
  // cached theme name. Bind an in-flight transfer to the account that asked.
  const transferredTheme = useRef<string | null>(null)
  useEffect(() => {
    if (startupSettled === false || sessionState !== 'authenticated') return
    if (!me || !pendingChoice || (pendingChoice.owner !== null && pendingChoice.owner !== me.user.id)) return
    writePendingThemeChoice(null)
    if (serverChoice !== undefined) { setPendingChoice(null); return }
    const key = JSON.stringify([me.user.id, pendingChoice.choice])
    if (transferredTheme.current === key) return
    transferredTheme.current = key
    setPendingChoice({ ...pendingChoice, owner: me.user.id })
    updatePreferences({ theme: pendingChoice.choice }, { onSettled: () => setPendingChoice((current) =>
      current?.owner === me.user.id ? null : current) })
  }, [me, pendingChoice, serverChoice, updatePreferences, startupSettled, sessionState])

  const setTheme = useCallback((nextTheme: Theme) => {
    setLocalChoice(nextTheme)
    writeThemeChoice(nextTheme)
    if (me) updatePreferences({ theme: nextTheme })
    else {
      writePendingThemeChoice(nextTheme)
      setPendingChoice({ choice: nextTheme, owner: null })
      transferredTheme.current = null
    }
  }, [me, updatePreferences])

  const value = useMemo<ThemeContextValue>(
    () => ({
      brand: signedIn && (catalogResolved || !themesLoading) && preview === null ? customTheme ?? null : null,
      organizationTheme: effective,
      setPreview,
      setTheme,
      // An organisation palette has no counterpart on UOA's page, so hand it
      // the built-in of the same appearance — the pair `system` already uses.
      signInTheme: applied === 'organization' || applied.startsWith('custom:') || applied === 'team-default'
        ? ((customTheme?.manifest.appearance ?? effective?.colorScheme) === 'light' ? 'daylight' : 'midnight')
        : applied as SignInTheme,
      theme: choice,
      followsDefault: signedIn ? serverChoice === 'team-default' || serverChoice === undefined
        : localChoice === 'team-default' || localChoice === null,
      themes: [...(themeSettings?.themes.map((custom) => ({ id: `custom:${custom.id}` as Theme, custom })) ?? []), ...(savedEvaluated
        ? [
          {
            id: 'organization' as const,
          },
          ...BUILT_IN_THEMES,
        ]
        : BUILT_IN_THEMES)],
    }),
    [applied, choice, effective, savedEvaluated, setTheme, themeSettings,
      customTheme, serverChoice, localChoice, signedIn, catalogResolved, themesLoading, preview],
  )

  return (
    <ThemeContext.Provider value={value}>
      <div className="min-h-screen text-[color:var(--tx)]" aria-busy={paintedScope !== scope && !appearanceError}>
        {paintedScope === scope ? children : renderPending?.({ error: appearanceError, onRetry: () => {
            if (themesQuery.isError) void themesQuery.refetch()
            if (organizationQuery.isError) void organizationQuery.refetch()
          } })}
      </div>
    </ThemeContext.Provider>
  )
}

export const useTheme = () => {
  const context = useContext(ThemeContext)

  if (!context) {
    throw new Error('useTheme must be used within ThemeProvider')
  }

  return context
}

export { DEFAULT_THEME }
