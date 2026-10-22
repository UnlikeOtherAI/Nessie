import type { ModelCustomerPrice, ModelHostingRegion } from '@nessie/schemas'

import type { Translate } from '../../model-tiers/tier-copy'

/**
 * What Admin › AI models shows, as the screen reads it. `ModelsScopeHome`
 * fills it from the facades; the fixture fills it with mock data, so the
 * screen is approved and photographed over the same shapes it ships with.
 */

/** Whose models the page is showing: the organisation's, or the team the person is working in. */
export type ModelsScope =
  | { kind: 'organisation' }
  | { kind: 'team'; teamId: string; teamName: string }

/** Where a ladder in force comes from, in the words the page uses. */
export type ChoicesSource = 'installation' | 'organisation' | 'team'

/**
 * Simple choices as this scope has them, for the one-line summary on the
 * home. `only` means the picker offers only the choices; `any` means the
 * choices exist (Simple setup offers them) but people can still pick any
 * model; `none` means no scope set any.
 */
export type ChoicesSummary =
  | { kind: 'loading' }
  | { kind: 'none' }
  | { kind: 'any' | 'only'; locked: boolean; names: string[]; source: ChoicesSource }

export type ProfilesSummary =
  | { loading: true }
  | { hidden: number; offered: number }

/**
 * AI on people's own computers. The control is shown only to the standing the
 * server grants it; everyone else is told who holds it. `canEdit` is false
 * under a lock from the organisation.
 */
export type OwnComputersPolicy =
  | {
    canEdit: boolean
    enabled: boolean
    lockedForTeams: boolean
    setAt: 'organisation' | 'team' | null
    standing: 'allowed'
  }
  | { standing: 'checking' | 'forbidden' | 'unavailable' }

/**
 * Where models may be hosted, at this scope: the regions that are on. A team
 * can only narrow the organisation's list, so at a team the organisation's
 * own list is carried too — a region the organisation turned off is shown
 * off and cannot be turned on here.
 */
export type HostingPolicy = {
  allowed: ModelHostingRegion[]
  /** False while the setting loads, and under a lock from the organisation. */
  canEdit: boolean
  /** The organisation's own list at a team; null at the organisation. */
  organisationAllowed: ModelHostingRegion[] | null
}

export type ModelTest =
  | { kind: 'testing' }
  | { kind: 'result'; latencyMs: number; message: string; ok: boolean }

/** One row of the catalogue: one provider/model pair this Nessie can run. */
export type CatalogueRow = {
  /** Agents here pinned to this exact pair; nothing is drawn for zero. */
  agentCount: number
  /** Off because of the scope's hosting regions, whatever the pair's own switch says. */
  blockedByRegion: boolean
  displayName: string
  description?: string
  pricing?: ModelCustomerPrice
  pricingState?: 'loading' | 'unavailable'
  enabled: boolean
  /** Where the pair's host stands, or null for a service Nessie does not know. */
  hostingRegion: ModelHostingRegion | null
  model: string
  provider: string
  providerDisplayName: string
  test?: ModelTest
}

export const rowId = (row: Pick<CatalogueRow, 'model' | 'provider'>): string => `${row.provider}/${row.model}`

export type CatalogueFilters = {
  model: string
  provider: string
}

export type CataloguePage = {
  canNext: boolean
  canPrevious: boolean
  error?: string
  /** The pager's range sentence, the shared list hook's own. */
  label: string
  loading: boolean
  /** Zero-based, as the shared pager counts. */
  page: number
  pageCount: number
  pageSize: number
  rows: CatalogueRow[]
  /** The server's count of matching pairs, not the rows on this page. */
  total: number | undefined
}

export type ModelsHomeData = {
  paymentCollectionEnabled?: boolean
  catalogue: CataloguePage
  choices: ChoicesSummary
  filters: CatalogueFilters
  hosting: HostingPolicy
  ownComputers: OwnComputersPolicy
  /** Profiles belong to the organisation; a team's home has none. */
  profiles?: ProfilesSummary
  scope: ModelsScope
}

const DOT = ' · '

/** The Simple choices row's one line. `t` is the `aiModels` namespace. */
export const choicesSentence = (summary: ChoicesSummary, scope: ModelsScope, t: Translate): string => {
  if (summary.kind === 'loading') return t('rows.loading')
  if (summary.kind === 'none') return t('rows.choices.none')
  const parts = [summary.names.join(', ')]
  if (summary.source === 'installation') parts.push(t('rows.choices.installation'))
  else if (scope.kind === 'team') parts.push(t(summary.source === 'team' ? 'rows.choices.team' : 'rows.choices.organisation'))
  parts.push(t(summary.kind === 'only' ? 'rows.choices.only' : 'rows.choices.any'))
  if (summary.locked) parts.push(t('rows.choices.locked'))
  return parts.join(DOT)
}

/** The Model profiles row's one line. */
export const profilesSentence = (summary: ProfilesSummary, t: Translate): string => {
  if ('loading' in summary) return t('rows.loading')
  if (summary.offered + summary.hidden === 0) return t('rows.profiles.none')
  const parts = [t('rows.profiles.offered', { count: summary.offered })]
  if (summary.hidden > 0) parts.push(t('rows.profiles.hidden', { count: summary.hidden }))
  return parts.join(DOT)
}

/** The own-computers row's one line: what it does, then where it stands. */
export const ownComputersSentence = (policy: OwnComputersPolicy, scope: ModelsScope, t: Translate): string => {
  switch (policy.standing) {
    case 'checking':
      return t('rows.ownComputers.checking')
    case 'unavailable':
      return t('rows.ownComputers.unavailable')
    case 'forbidden':
      return t('rows.ownComputers.forbidden')
    case 'allowed': {
      const state = !policy.enabled
        ? t('rows.ownComputers.off')
        : policy.setAt === 'team' && scope.kind === 'team'
          ? t('rows.ownComputers.onTeam', { team: scope.teamName })
          : t('rows.ownComputers.onEveryone')
      const lock = !policy.canEdit && scope.kind === 'team' ? [t('rows.ownComputers.lockedAbove')] : []
      return [t('rows.ownComputers.what'), state, ...lock].join(' ')
    }
  }
}

/** The In use cell: who still depends on this row before anyone flips its switch. */
export const inUseSentence = (row: Pick<CatalogueRow, 'agentCount' | 'enabled'>, t: Translate): string | null => {
  if (row.agentCount === 0) return null
  return t(row.enabled ? 'models.inUse' : 'models.stillUsed', { count: row.agentCount })
}

/** A test's answer as one sentence named by its model; the provider's own words stay verbatim. */
export const testSentence = (row: CatalogueRow, test: Extract<ModelTest, { kind: 'result' }>, t: Translate): string => {
  const seconds = (Math.round(test.latencyMs / 100) / 10).toFixed(1)
  if (test.ok) {
    return test.message
      ? t('models.testWorks', { model: row.displayName, reply: test.message, seconds })
      : t('models.testWorksNoReply', { model: row.displayName, seconds })
  }
  return test.message
    ? t('models.testFailed', { message: test.message, model: row.displayName, provider: row.providerDisplayName })
    : t('models.testFailedNoReason', { model: row.displayName, provider: row.providerDisplayName })
}

/** A region's name in the reader's words. */
export const regionName = (region: ModelHostingRegion, t: Translate): string => t('regions.' + region)
