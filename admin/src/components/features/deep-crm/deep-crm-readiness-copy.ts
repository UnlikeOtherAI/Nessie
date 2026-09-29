import { ApiClientError } from '@nessie/client-core'
import type { DeepCrmReadiness, DeepCrmReadinessState, DeepCrmSyncHealthReason } from '@nessie/schemas'
import i18n from '../../../i18n/i18n'
import enGB from '../../../i18n/locales/en-GB/deepCrm.json'
import { CRM_SETTINGS_PATH } from '../../../facades/integrations/deep-crm-hooks'

/**
 * What every DeepCRM surface says about the team's DeepCRM, from the products
 * list's `crm` verdict (docs/plans/2026-09-28-deepcrm-agent-tools/
 * team-enablement.md → "The app page"). Pure, so every wording is tested
 * without a DOM. The verdict is the server's; nothing here re-derives it, and
 * a state this admin does not know is a contract break that throws — a
 * sentence guessed for it would be the DeepWater failure of saying something
 * untrue about access.
 */

/** Localised DeepCRM copy for pure helpers outside React. */
export const deepCrmText = (
  key: string,
  values: Record<string, string | number> = {},
): string => {
  if (i18n.isInitialized) return i18n.t(key, { ns: 'deepCrm', ...values })
  const plural = typeof values.count === 'number' ? `${key}_${values.count === 1 ? 'one' : 'other'}` : null
  const lookup = (path: string) => path.split('.').reduce<unknown>(
    (value, segment) => value && typeof value === 'object'
      ? (value as Record<string, unknown>)[segment]
      : undefined,
    enGB,
  )
  const template = (plural ? lookup(plural) : undefined) ?? lookup(key)
  if (typeof template !== 'string') return key
  return Object.entries(values).reduce(
    (copy, [name, value]) => copy.replaceAll(`{{${name}}}`, String(value)),
    template,
  )
}

/** The two things a team owner or admin can press on the app page. */
export type DeepCrmTeamControl = 'refresh' | 'sync_as_me'

export type DeepCrmReadinessCopy = {
  /** The bold opening of the line: where DeepCRM stands. */
  headline: string
  /** The rest of the line, or null. */
  detail: string | null
  /** What the viewer may press; empty unless they may configure the team. */
  controls: DeepCrmTeamControl[]
  /** A way forward that is a place, not an action. */
  link: { href: string; label: string } | null
  /** One line beneath the controls: what pressing means, or who can. */
  note: string | null
}

/**
 * Reasons that mean this Nessie cannot reach DeepCRM at all, rather than that
 * DeepCRM was down: an operator's job, so nobody is offered Refresh. Typed
 * against the schema's reasons, so a renamed one fails to compile here.
 */
const NOT_CONFIGURED_REASONS: ReadonlySet<string> = new Set<DeepCrmSyncHealthReason>([
  'not_configured',
  'deployment_fault',
])
const NOT_CONFIGURED: DeepCrmSyncHealthReason = 'not_configured'

export const isDeepCrmNotConfigured = (readiness: Pick<DeepCrmReadiness, 'health' | 'state'>): boolean =>
  readiness.state === 'unavailable' && NOT_CONFIGURED_REASONS.has(readiness.health.reason ?? '')

export type ReadinessCopyContext = {
  /** The team's name as stored; null when not read yet. */
  teamName: string | null
  /** A timestamp in words ("5 min ago"), in the viewer's language. */
  formatTime: (iso: string) => string
  /** Where the page's Agents tab is (`?tab=agents` on the app page). */
  agentsTabHref: string
}

const STATES: readonly DeepCrmReadinessState[] = [
  'ready', 'not_selected', 'not_synced', 'needs_reauthorization', 'unavailable',
]

/** Words for every `crm.state`; an unknown one throws. */
export const readinessCopy = (
  readiness: DeepCrmReadiness,
  context: ReadinessCopyContext,
): DeepCrmReadinessCopy => {
  const team = context.teamName ?? deepCrmText('team.thisTeam')
  const configure = readiness.viewer.canConfigure
  const since = readiness.lastSyncedAt ? context.formatTime(readiness.lastSyncedAt) : null
  const askAdmin = configure ? null : deepCrmText('readiness.askAdminToSync')

  switch (readiness.state) {
    case 'ready':
      return {
        controls: configure ? ['refresh'] : [],
        detail: [
          deepCrmText('readiness.toolCount', {
            count: readiness.toolCount,
            groups: readiness.groupCount,
          }),
          ...(since ? [deepCrmText('readiness.syncedAt', { when: since })] : []),
        ].join(' · '),
        headline: deepCrmText('readiness.onFor', { team }),
        link: configure
          ? { href: context.agentsTabHref, label: deepCrmText('readiness.chooseTools') }
          : null,
        note: null,
      }
    case 'not_selected':
      return {
        controls: [],
        detail: deepCrmText('readiness.notSelectedDetail', { team }),
        headline: deepCrmText('readiness.notSelected'),
        link: configure
          ? { href: CRM_SETTINGS_PATH, label: deepCrmText('readiness.chooseInSettings') }
          : null,
        note: configure ? null : deepCrmText('readiness.askAdminToChoose'),
      }
    case 'not_synced':
      return {
        controls: configure ? ['sync_as_me'] : [],
        detail: null,
        headline: deepCrmText('readiness.notSynced', { team }),
        link: null,
        note: askAdmin ?? deepCrmText('readiness.syncAsMeNote'),
      }
    case 'needs_reauthorization':
      return {
        controls: configure ? ['sync_as_me'] : [],
        detail: since
          ? deepCrmText('readiness.needsReauthorizationSince', { when: since })
          : deepCrmText('readiness.needsReauthorizationDetail'),
        headline: deepCrmText('readiness.needsReauthorization'),
        link: null,
        note: askAdmin ?? deepCrmText('readiness.syncAsMeNote'),
      }
    case 'unavailable': {
      if (isDeepCrmNotConfigured(readiness)) {
        return {
          controls: [],
          detail: deepCrmText('readiness.notConfiguredDetail'),
          headline: deepCrmText('readiness.notConfigured'),
          link: null,
          note: null,
        }
      }
      const at = readiness.health.at ? context.formatTime(readiness.health.at) : null
      return {
        controls: configure ? ['refresh'] : [],
        detail: at
          ? deepCrmText('readiness.unreachableAt', { when: at })
          : deepCrmText('readiness.unreachableDetail'),
        headline: deepCrmText('readiness.unreachable'),
        link: null,
        note: null,
      }
    }
    default: {
      const unknown: string = readiness.state
      throw new Error(`[deep-crm] no words for readiness state "${unknown}"; known: ${STATES.join(', ')}`)
    }
  }
}

/** Where the agents list is: the Clients line sends a person to pick tools per agent. */
export const AGENTS_PATH = '/admin/agents'

/**
 * The Clients › CRM settings line under a saved DeepCRM choice
 * (team-enablement.md → "The Clients CRM settings page"): the same verdict,
 * said from where the team's CRM is chosen — so the team that chose DeepCRM
 * before agents could use it is offered Sync as me without having to know the
 * app page exists. `not_selected` says nothing here: this page is where it is
 * chosen.
 */
export const crmSettingsReadinessCopy = (
  readiness: DeepCrmReadiness,
  context: ReadinessCopyContext,
): DeepCrmReadinessCopy | null => {
  switch (readiness.state) {
    case 'ready':
      return {
        controls: [],
        detail: null,
        headline: deepCrmText('crmSettings.ready'),
        link: { href: AGENTS_PATH, label: deepCrmText('crmSettings.openAgents') },
        note: null,
      }
    case 'not_selected':
      return null
    case 'not_synced': {
      const copy = readinessCopy(readiness, context)
      return { ...copy, headline: deepCrmText('crmSettings.notSynced') }
    }
    case 'needs_reauthorization':
    case 'unavailable':
      return readinessCopy(readiness, context)
    default: {
      const unknown: string = readiness.state
      throw new Error(`[deep-crm] no words for readiness state "${unknown}"; known: ${STATES.join(', ')}`)
    }
  }
}

/**
 * Why Refresh or Sync as me was refused, in words (team-enablement.md → "Sync
 * and repair"). The projection is untouched by every refusal, so none of them
 * takes a tool away.
 */
export const syncFailureCopy = (error: unknown): string => {
  if (!(error instanceof ApiClientError)) return deepCrmText('sync.failed')
  switch (error.code) {
    case 'DEEP_CRM_NOT_TEAM_CRM':
      return deepCrmText('sync.notTeamCrm')
    case 'DEEPCRM_SIGN_IN_REQUIRED':
      return deepCrmText('sync.signInRequired')
    case 'DEEP_CRM_SYNC_FORBIDDEN':
      return deepCrmText('sync.forbidden')
    case 'DEEP_CRM_UNAVAILABLE': {
      const reason = (error.details as { reason?: unknown } | undefined)?.reason
      return deepCrmText(reason === NOT_CONFIGURED ? 'sync.notConfigured' : 'sync.unreachable')
    }
    default:
      return deepCrmText('sync.failed')
  }
}
