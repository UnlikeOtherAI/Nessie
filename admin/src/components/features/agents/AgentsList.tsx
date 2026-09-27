import { faPlus } from '@fortawesome/free-solid-svg-icons'
import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useAgents } from '../../../facades/agents/hooks'
import { useDeleteAgent } from '../../../facades/agents/mutations'
import { useScrollMemory } from '../../../hooks/useScrollMemory'
import type { AgentRecord } from '../../../lib/api-client'
import { useAuthSession } from '../../../providers/AuthSessionProvider'
import { useTabParam } from '../../../navigation/useTabParam'
import { TabBar } from '../../primitives/TabBar'
import { PaginationFooter } from '../../shared/PaginationFooter'
import { ScreenHeader } from '../../shared/ScreenHeader'
import { ConfirmDialog } from '../../shared/ConfirmDialog'
import { AgentsTable } from './AgentsTable'
import {
  AGENT_SCOPES,
  getAgentScope,
  type AgentScope,
} from '../../shared/agent-scope'
import { loadAgentsListState, saveAgentsListState } from './agents-list-state'
import { formErrorMessage } from '../../../facades/forms/form-errors'

const emptyBuckets = (): Record<AgentScope, AgentRecord[]> => ({
  global: [],
  personal: [],
  team: [],
})

export const AgentsList = () => {
  const { t } = useTranslation('agents')
  const navigate = useNavigate()
  const { token } = useAuthSession()
  // `scope: 'all'` so the read-only system tier (the Personal Assistant + global
  // system agents) is available to bucket, not just the shared team agents.
  const { data: agents = [], isPending } = useAgents({ scope: 'all' })

  const [initialState] = useState(loadAgentsListState)
  // `scope` in the URL, seeded from the session ledger: a pasted
  // `/admin/agents?scope=personal` opens on Personal, and arriving with no param
  // restores the scope this reader left on (docs/navigation/overview.md §1, "Tab hosts").
  const [activeScope, setActiveScope] = useTabParam(
    'scope',
    AGENT_SCOPES,
    initialState.activeScope,
  )
  const [pageByScope, setPageByScope] = useState(initialState.pageByScope)
  const [pageSize, setPageSize] = useState(initialState.pageSize)
  // Agents → Admin is the owning surface for deleting an agent (Rule zero: it
  // is where a person already stands when the question arises). The row draws
  // the control only for an agent they may edit; this owns the confirmation and
  // the failure message.
  const [pendingDelete, setPendingDelete] = useState<AgentRecord | null>(null)
  const [deleteError, setDeleteError] = useState<string | null>(null)
  const deleteAgent = useDeleteAgent()

  useEffect(() => {
    saveAgentsListState({ activeScope, pageByScope, pageSize })
  }, [activeScope, pageByScope, pageSize])

  // Only root agents are listed; sub-agents are reached from the detail page.
  const buckets = useMemo(() => {
    const grouped = emptyBuckets()
    for (const agent of agents) {
      if (agent.parentAgentId) continue
      grouped[getAgentScope(agent)].push(agent)
    }
    for (const scope of AGENT_SCOPES) {
      grouped[scope].sort((left, right) => left.name.localeCompare(right.name))
    }
    return grouped
  }, [agents])

  const scopeAgents = buckets[activeScope]
  const totalPages = Math.max(1, Math.ceil(scopeAgents.length / pageSize))
  const page = Math.min(pageByScope[activeScope], totalPages - 1)
  const pageAgents = scopeAgents.slice(page * pageSize, page * pageSize + pageSize)

  const setPage = (next: number) => {
    setPageByScope((prev) => ({ ...prev, [activeScope]: next }))
  }
  const setPageSizeAndReset = (next: number) => {
    setPageSize(next)
    setPageByScope((previous) => ({ ...previous, [activeScope]: 0 }))
  }

  const scroll = useScrollMemory(`agents:list:${activeScope}`)

  const rangeStart = scopeAgents.length === 0 ? 0 : page * pageSize + 1
  const rangeEnd = Math.min((page + 1) * pageSize, scopeAgents.length)

  return (
    <div className="flex h-full flex-col">
      {/* The Agents root is a Tab host: the scope strip is the header's own
          tabs slot and the scope description its subtitle, so the section
          has one header rather than a hero plus the route's own bar. */}
      <ScreenHeader
        actions={[{
          icon: faPlus,
          id: 'new-agent',
          label: t('list.newAgent'),
          onSelect: () => void navigate('/admin/agents/designer'),
          primary: true,
          priority: 100,
        }]}
        subtitle={
          <p className="text-sm text-[color:var(--tx3)]">
            {t(`list.scope.${activeScope}.description`)}
          </p>
        }
        tabs={
          <TabBar
            ariaLabel={t('list.scope.ariaLabel')}
            items={AGENT_SCOPES.map((scope) => ({
              count: buckets[scope].length,
              label: t(`list.scope.${scope}.label`),
              value: scope,
            }))}
            onChange={setActiveScope}
            value={activeScope}
          />
        }
        title={t('list.title')}
      />

      <div
        className="min-h-0 flex-1 overflow-y-auto px-[var(--page-gutter)] py-4"
        onScroll={scroll.onScroll}
        ref={scroll.ref}
      >
        <AgentsTable
          agents={pageAgents}
          emptyMessage={t(`list.scope.${activeScope}.empty`)}
          isLoading={isPending}
          onDelete={(agent) => {
            setDeleteError(null)
            setPendingDelete(agent)
          }}
          onOpen={(agentId) => void navigate(`/admin/agents/${agentId}`)}
          token={token}
        />
      </div>

      <ConfirmDialog
        body={
          <div className="grid gap-2">
            <p>
              {pendingDelete
                ? t('list.deleteBody', { name: pendingDelete.name })
                : ''}
            </p>
            {deleteError ? (
              <p className="text-[color:var(--danger-text)]" role="alert">{deleteError}</p>
            ) : null}
          </div>
        }
        confirmLabel={t('list.deleteAgent')}
        destructive
        onCancel={() => {
          setPendingDelete(null)
          setDeleteError(null)
        }}
        onConfirm={() => {
          if (!pendingDelete) return
          void (async () => {
            try {
              await deleteAgent.mutateAsync(pendingDelete.id)
              setPendingDelete(null)
            } catch (error) {
              // The server is the authority; its refusal belongs on the dialog
              // rather than in a rejected promise nobody sees.
              setDeleteError(formErrorMessage(error, t('list.deleteFailed')))
            }
          })()
        }}
        open={pendingDelete !== null}
        pending={deleteAgent.isPending}
        title={pendingDelete ? t('list.deleteTitleNamed', { name: pendingDelete.name }) : t('list.deleteTitle')}
      />

      {/* Always visible: an empty or single-page scope keeps its size control,
          and the table above it does not grow and shrink as pages change. */}
      <PaginationFooter
        canNext={page < totalPages - 1}
        canPrevious={page > 0}
        className="px-6 py-3"
        label={
          scopeAgents.length === 0
            ? t('list.noAgents')
            : t('list.range', { start: rangeStart, end: rangeEnd, total: scopeAgents.length })
        }
        onPageChange={setPage}
        onPageSizeChange={setPageSizeAndReset}
        page={page}
        pageCount={totalPages}
        pageSize={pageSize}
      />
    </div>
  )
}
