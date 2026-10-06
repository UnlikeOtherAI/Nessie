/**
 * What Admin › AI models shows, as the screen reads it. The page is drawn from
 * this model so it can be approved over mock data before the facades are
 * wired to it (skills/ui-design/SKILL.md § 6).
 */

/** Whose models the page is showing: the organisation's, or the team the person is working in. */
export type ModelsScope =
  | { kind: 'organisation' }
  | { kind: 'team'; teamId: string; teamName: string }

export const scopeName = (scope: ModelsScope): string =>
  scope.kind === 'organisation' ? 'Organisation' : scope.teamName

/** Where a ladder in force comes from, in the words the page uses. */
export type ChoicesSource = 'installation' | 'organisation' | 'team'

/**
 * Simple choices as this scope has them, for the one-line summary on the
 * home. `on` means the model picker offers only the choices; `off` means the
 * levels exist (Simple setup offers them) but the picker still lists every
 * model; `none` means no scope set any.
 */
export type ChoicesSummary =
  | { kind: 'none' }
  | { kind: 'off' | 'on'; locked: boolean; names: string[]; source: ChoicesSource }

export type ProfilesSummary = {
  approved: number
  off: number
  waiting: number
}

/**
 * AI on people's own computers. The control is shown only to the standing the
 * server grants it; everyone else is told who holds it.
 */
export type OwnComputersPolicy =
  | { enabled: boolean; lockedForTeams: boolean; setAt: 'organisation' | 'team' | null; standing: 'allowed' }
  | { standing: 'checking' | 'forbidden' | 'unavailable' }

export type ModelTest =
  | { kind: 'testing' }
  | { kind: 'result'; latencyMs: number; message: string; ok: boolean }

/** One row of the catalogue: one provider/model pair this Nessie can run. */
export type CatalogueRow = {
  /** Agents here pinned to this exact pair; nothing is drawn for zero. */
  agentCount: number
  displayName: string
  enabled: boolean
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
  error?: string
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
  catalogue: CataloguePage
  choices: ChoicesSummary
  filters: CatalogueFilters
  ownComputers: OwnComputersPolicy
  /** Profiles belong to the organisation; a team's home has none. */
  profiles?: ProfilesSummary
  scope: ModelsScope
}

const list = (names: string[]): string => names.join(', ')

/** The Simple choices row's one line. */
export const choicesSentence = (summary: ChoicesSummary, scope: ModelsScope): string => {
  if (summary.kind === 'none') return 'Not set up · people pick models by name'
  const from = summary.source === 'installation'
    ? 'the installation’s defaults'
    : summary.source === 'organisation' ? 'the organisation’s' : 'this team’s own'
  const picker = summary.kind === 'on' ? 'the picker offers only these' : 'people can still pick any model'
  const whose = scope.kind === 'team' || summary.source === 'installation' ? ` · ${from}` : ''
  const lock = summary.locked ? ' · locked' : ''
  return `${list(summary.names)}${whose} · ${picker}${lock}`
}

/** The Model profiles row's one line. */
export const profilesSentence = (summary: ProfilesSummary): string => {
  const total = summary.approved + summary.waiting + summary.off
  if (total === 0) return 'None yet · a named model for a kind of work that anyone can pick'
  const parts = [`${summary.approved} ${summary.approved === 1 ? 'profile' : 'profiles'} people can pick`]
  if (summary.waiting > 0) parts.push(`${summary.waiting} waiting for approval`)
  if (summary.off > 0) parts.push(`${summary.off} switched off`)
  return parts.join(' · ')
}

/** The own-computers row's one line. */
export const ownComputersSentence = (policy: OwnComputersPolicy, scope: ModelsScope): string => {
  switch (policy.standing) {
    case 'checking':
      return 'Checking who may set this…'
    case 'unavailable':
      return 'We couldn’t check whether you may set this. Try again in a moment.'
    case 'forbidden':
      return 'Only an organisation administrator sets this.'
    case 'allowed': {
      if (policy.setAt === null) return 'Off until an organisation administrator turns it on'
      const where = policy.setAt === 'organisation' ? 'the organisation' : scope.kind === 'team' ? scope.teamName : 'this team'
      const state = policy.enabled ? 'On' : 'Off'
      const lock = policy.lockedForTeams && scope.kind === 'organisation' ? ' · teams can’t change it' : ''
      return `${state} · set for ${where}${lock}`
    }
  }
}

/** The In use cell: who still depends on this row before anyone flips its switch. */
export const inUseSentence = (row: Pick<CatalogueRow, 'agentCount' | 'enabled'>): string | null => {
  if (row.agentCount === 0) return null
  const agents = `${row.agentCount} ${row.agentCount === 1 ? 'agent' : 'agents'}`
  return row.enabled ? agents : `Still used by ${agents}`
}
