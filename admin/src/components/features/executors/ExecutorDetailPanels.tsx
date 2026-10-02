import { useTranslation } from 'react-i18next'
import type { ReactNode } from 'react'
import type { UseQueryResult } from '@tanstack/react-query'
import { ApiClientError } from '@nessie/client-core'
import {
  formatAccountId,
  type ExecutorRecordResponse,
  type PreparedExecutorAccessChangeResponse,
} from '@nessie/schemas'
import type { ExecutorAccessViewWithLocalMcp } from '../../../facades/executors/local-mcp'
import { QueryState } from '../../shared/QueryState'
import { Section } from '../../shared/PageBody'
import { ExecutorActivityPanel } from './ExecutorActivityPanel'
import { AllowAgents } from '../accounts/AllowAgents'
import { ExecutorDraftsList, type PreparedExecutorPromotion } from './ExecutorDraftsDialog'
import { ExecutorHostSessionList } from './ExecutorHostSessionList'
import { ExecutorLeasesPanel } from './ExecutorLeasesPanel'
import { ExecutorLocalMcpPanel } from './ExecutorLocalMcpPanel'
import { ExecutorOverviewPanel } from './ExecutorOverviewPanel'
import { ExecutorPermissionsPanel } from './ExecutorPermissionsPanel'
import { ExecutorStandingAccessPanel } from './ExecutorStandingAccessPanel'

/**
 * A computer's page (docs/plans/2026-09-26-admin-ux-overhaul.md §6.3):
 * Overview (status, what it offers) · Agents (which may use it) · Sharing
 * (with whom) · Sessions (local apps, the coding sessions open there, and the
 * sessions you can watch) · Activity (in use now, standing access, your
 * changes to review, recent work). The lifecycle stays in the header's
 * Computer menu; the page's strip holds the selection in `?tab=`.
 */
export const EXECUTOR_TAB_VALUES = ['overview', 'agents', 'sharing', 'sessions', 'activity'] as const
export type ExecutorTab = (typeof EXECUTOR_TAB_VALUES)[number]
export const EXECUTOR_TABS = [
  { label: 'Overview', value: 'overview' },
  { label: 'Agents', value: 'agents' },
  { label: 'Sharing', value: 'sharing' },
  { label: 'Sessions', value: 'sessions' },
  { label: 'Activity', value: 'activity' },
] as const

export const accessErrorLabel = (error: unknown): string =>
  error instanceof ApiClientError && error.code === 'INVALID_RESPONSE'
    ? 'This Nessie is older than the server it is talking to, so it cannot read this '
      + 'computer’s access. Update or reinstall Nessie Desktop.'
    : 'This computer’s access could not be loaded.'

type ExecutorDetailPanelsProps = {
  accessQuery: UseQueryResult<ExecutorAccessViewWithLocalMcp>
  executor: ExecutorRecordResponse
  /** Whether a local model connection runs on this computer (Overview says so). */
  hasLocalModels?: boolean
  onPrepared: (prepared: PreparedExecutorAccessChangeResponse) => void
  /** A reviewed draft from this computer, prepared for its own confirmation. */
  onPreparedPromotion?: (prepared: PreparedExecutorPromotion) => void
  tab: ExecutorTab
  teamId?: string
}

const MANAGERS_ONLY = 'Only this computer’s administrators can choose its agents and sharing, and see its activity.'

export const ExecutorDetailPanels = ({
  accessQuery, executor, hasLocalModels = false, onPreparedPromotion, tab, teamId,
}: ExecutorDetailPanelsProps) => {
  // A previous machine's cached result must never describe this one's grants.
  const access = accessQuery.data?.executorId === executor.id ? accessQuery.data : undefined
  const { t } = useTranslation('executors')
  const accessState = (render: (loaded: ExecutorAccessViewWithLocalMcp) => ReactNode) => (
    <QueryState className="py-6" errorLabel={accessErrorLabel(accessQuery.error)} loadingLabel="Loading computer…" query={accessQuery}>
      {() => (access ? render(access) : null)}
    </QueryState>
  )

  if (tab === 'overview') {
    return <ExecutorOverviewPanel {...(access ? { access } : {})} executor={executor} hasLocalModels={hasLocalModels} />
  }
  if (tab === 'sessions') {
    // A session shared with a reader is theirs to open whatever else they may
    // do here, so that list never waits on — or fails with — the access read.
    return (
      <ExecutorHostSessionList executorId={executor.id}>
        {accessState((loaded) => (loaded.canManage ? (
          <ExecutorLocalMcpPanel descriptorRevisions={loaded.descriptorRevisions ?? []}
            executorId={executor.id} localMcp={loaded.localMcp} />
        ) : null))}
        <Section description={t('sessions.computerDescription')} title={t('sessions.computerTitle')}>
          {null}
        </Section>
      </ExecutorHostSessionList>
    )
  }
  const managersOnly = <p className="text-sm text-[color:var(--tx2)]">{MANAGERS_ONLY}</p>
  return accessState((loaded) => {
    if (tab === 'activity') {
      // Your own drafts are yours to apply whatever standing you have here;
      // what the machine is doing for everyone else is its administrators'.
      return (
        <div className="grid gap-6">
          {loaded.canManage ? <ExecutorLeasesPanel executorId={executor.id} /> : managersOnly}
          {loaded.canManage && executor.scope.kind === 'private'
            ? <ExecutorStandingAccessPanel executorId={executor.id} /> : null}
          <Section
            description="Changes from runs you started here, waiting for you to apply them to the computer after a separate confirmation."
            title="Changes to review"
          >
            <ExecutorDraftsList
              executorId={executor.id}
              executors={[executor]}
              onPrepared={(prepared) => onPreparedPromotion?.(prepared)}
            />
          </Section>
          {loaded.canManage ? (
            <section aria-labelledby="executor-sessions-heading" className="grid gap-3">
              <h2 className="text-sm font-semibold text-[color:var(--tx)]" id="executor-sessions-heading">Recent work</h2>
              <ExecutorActivityPanel sessions={loaded.sessions ?? []} />
            </section>
          ) : null}
        </div>
      )
    }
    if (!loaded.canManage) return managersOnly
    // Which agents may use it is the one grant (plan §6.7, §10.2): the same
    // control an account's page and an agent's Access tab show.
    if (tab === 'agents') return <AllowAgents accountId={formatAccountId('computer', executor.id)} />
    return <ExecutorPermissionsPanel executorId={executor.id} teamId={teamId} />
  })
}
