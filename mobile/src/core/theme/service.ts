import type { ThemeSettings } from '@nessie/schemas/custom-theme'
import type { EvaluatedTheme } from '@nessie/schemas/organization-theme'
import { ThemeSettingsSchema } from '@nessie/schemas/custom-theme'
import type { SignInTheme } from '../../../../admin/src/lib/theme-storage'
import { DEFAULT_THEME, resolveThemeChoice, signInThemeOf } from '../../../../admin/src/providers/theme-resolution'
import type { CoreService, CoreServiceContext, MeResponse } from '../contract'
import type { AppCore } from '../navigation/app-core'
import { fieldsOf, readData } from '../navigation/read'
import { topOf } from '../navigation/reducer'
import { SessionEndedError } from '../session/request'
import { themeMessage, type Look } from './palette'

export type ThemeCore = Pick<AppCore, 'chrome' | 'navigation' | 'store'>

type Parts = {
  app: 'nessie' | 'family'
  platform: 'ios' | 'android'
  /** Whether the device is in its dark appearance now. */
  dark(): boolean
  onDark(listener: () => void): () => void
  /** The palette of an organisation's four colours, or null when it authored none. */
  evaluate(theme: unknown): EvaluatedTheme | null
  report(error: unknown): void
}

const THEMES = '/api/v1/identity/themes'
const ORGANIZATION = '/api/v1/identity/organizations/current'
const TEAM_PICTURE = '/api/v1/identity/team/avatar'

const familyLook = (me: MeResponse): Look['family'] => {
  // Loaded for a family only, as its tabs are (`facts.ts`).
  const { familyViewer, presentationOf } = require('../../../../admin/src/navigation/family-sections') as
    typeof import('../../../../admin/src/navigation/family-sections')
  return presentationOf(familyViewer(me))
}

/** The team can choose what a person sees who chose nothing, and only the catalogue says what a custom theme is. */
const needsCatalogue = (choice: string | undefined): boolean =>
  choice === undefined || choice === 'team-default' || choice.startsWith('custom:')

const isAppearance = (address: string | undefined): boolean =>
  /^\/(?:settings|admin\/personal)\/appearance\b/.test(address ?? '')

/**
 * The theme in force: the person's own choice, or their team's, or their
 * organisation's, in the light or the dark of the device. The rules are the
 * web's (`theme-resolution.ts`). Nothing is kept here beyond the session: the
 * colours of the last run are only what the first frame is drawn with.
 */
export class ThemeWatch {
  private core: ThemeCore | null = null
  private ran = false
  /** What is on screen for the person who is signed in. */
  private look: Look | null = null

  constructor(private readonly parts: Parts) {}

  attach(core: ThemeCore): void { this.core = core }

  readonly service: CoreService = { name: 'theme', start: context => {
    if (!this.core) throw new Error('The theme starts before the core it colours.')
    const stop = this.watch(this.core, context, !this.ran && this.core.chrome.getState().themed)
    this.ran = true
    return stop
  } }

  /** What the identity service's page wears when it opens from here. Signed out, that is the ordinary palette. */
  signInTheme = (): SignInTheme => {
    if (!this.look) return signInThemeOf(DEFAULT_THEME, undefined)
    const { applied, custom, organization } = this.look
    return signInThemeOf(applied, custom?.manifest.appearance ?? organization?.colorScheme)
  }

  /** `keeps`: the colours of the last run are on screen, and stay there while the server cannot be asked. */
  private watch(core: ThemeCore, context: CoreServiceContext, keeps: boolean): () => void {
    const { app, dark, evaluate, onDark, platform, report } = this.parts
    let settings: ThemeSettings | null = null
    /** Undefined until it is read. */
    let organization: EvaluatedTheme | null | undefined
    let failed = false
    let turn = 0
    let revision = 0
    let drawn = ''
    let unknown = ''
    let ended = false
    /** Whether somebody uploaded the team's picture, which the one in a theme does not cover. */
    let uploaded = false
    let asked: number | null = null

    const brand = (): void => {
      const logo = this.look?.custom?.logos?.team?.data
      core.chrome.brand(logo && !uploaded ? `data:image/png;base64,${logo}` : null)
      if (logo && asked !== core.chrome.getState().teamAvatarRevision) void askAboutPicture()
    }

    const askAboutPicture = async (): Promise<void> => {
      const mine = asked = core.chrome.getState().teamAvatarRevision
      try {
        const answer = await context.request(TEAM_PICTURE)
        if (ended || mine !== asked) return
        uploaded = answer.ok && answer.headers.get('x-uoa-avatar-source') !== 'generated'
        brand()
      } catch (error) {
        if (error instanceof SessionEndedError) return
        // Asked again when the app comes back to the front.
        asked = null
        report(error)
      }
    }

    const draw = (): void => {
      if (ended) return
      const { me } = context.session()
      const { layout } = core.navigation.getView().state
      const serverChoice = me.user.preferences?.theme
      const custom = settings?.themes ?? []
      const systemDark = dark()
      const { applied, choice } = resolveThemeChoice({
        localChoice: null, serverChoice, signedIn: true, systemDark, organizationHasTheme: Boolean(organization),
        availableCustomThemes: custom.map(({ id }) => `custom:${id}`),
        ...(settings ? { defaultChoice: settings.effectiveDefault } : {}),
      })
      // Chosen on another device, or uploaded since the catalogue was read. Asked for once.
      if (settings && serverChoice?.startsWith('custom:') && unknown !== serverChoice
        && !custom.some(({ id }) => `custom:${id}` === serverChoice)) {
        unknown = serverChoice
        void read().catch(report)
      }
      const family = app === 'family' ? familyLook(me) : null
      // A family's look covers whatever theme its team has, and follows the device at once.
      const missing = !family && ((needsCatalogue(serverChoice) && !settings)
        || (choice === 'organization' && organization === undefined))
      if (missing && (keeps || !failed)) return
      const look: Look = {
        applied, organization: organization ?? null, dark: systemDark, single: !layout.besideList,
        custom: custom.find(({ id }) => `custom:${id}` === applied) ?? null,
        focus: me.user.preferences?.focusModeEnabled === true,
        family,
      }
      this.look = look
      const next = JSON.stringify([revision, applied, look.dark, look.single, look.focus, look.family])
      if (next === drawn) return
      drawn = next
      core.chrome.dispatch(themeMessage(look, platform))
      brand()
    }

    const read = async (): Promise<void> => {
      const mine = ++turn
      const [catalogue, own] = await Promise.allSettled([
        readData(context.request, THEMES).then(data => ThemeSettingsSchema.parse(data)),
        readData(context.request, ORGANIZATION).then(data => evaluate(fieldsOf(data).theme)),
      ])
      if (ended || mine !== turn) return
      if (catalogue.status === 'fulfilled') settings = catalogue.value
      if (own.status === 'fulfilled') organization = own.value
      failed = false
      for (const result of [catalogue, own]) {
        if (result.status === 'fulfilled') continue
        failed = true
        if (!(result.reason instanceof SessionEndedError)) report(result.reason)
      }
      revision += 1
      draw()
    }

    let at = topOf(core.navigation.getView().state)?.address
    const moved = (): void => {
      const from = at
      at = topOf(core.navigation.getView().state)?.address
      // A theme was perhaps uploaded there, or made the team's default.
      if (isAppearance(from) && !isAppearance(at)) void read().catch(report)
      draw()
    }
    const stops = [
      core.store.subscribe(({ next }) => { if (next.phase === 'signed-in') draw() }),
      core.navigation.subscribe(moved), onDark(draw),
      core.chrome.subscribe(() => { if (asked !== null && this.look) brand() }),
      context.onForeground(foreground => {
        if (!foreground) return
        draw()
        brand()
        void read().catch(report)
      }),
    ]
    draw()
    void read().catch(report)
    return () => {
      ended = true
      this.look = null
      for (const stop of stops) stop()
    }
  }
}
