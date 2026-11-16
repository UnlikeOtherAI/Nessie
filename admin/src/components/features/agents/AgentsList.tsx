
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { useOverlayLayerCovered } from '../../../navigation/overlay-layer'
import { PageFooter } from '../../shared/PageBody'

import { useState } from 'react'

import { useTranslation } from 'react-i18next'
import { useAgentList } from '../../../facades/agents/hooks'
import { useDebouncedValue } from '../../../hooks/useDebouncedValue'
import { useScrollMemory } from '../../../hooks/useScrollMemory'
import type { AgentListRow } from '@nessie/schemas'
import { useAuthSession } from '../../../providers/AuthSessionProvider'
import { CatalogueSearchInput } from '../../shared/catalogue/CatalogueSearchInput'
import { PaginationFooter } from '../../shared/PaginationFooter'
import { ScreenHeader } from '../../shared/ScreenHeader'
import { AgentDeleteDialog } from './AgentDeleteDialog'
import { AgentsTable } from './AgentsTable'
import { AgentsHomeTabs } from './AgentsHomeTabs'

/**
 * Everyone who works here, in one list: the reader's own agents, the team's and
 * the ones every team starts with. Who an agent works for is a pill on its row,
 * never a tab to look behind, so nobody has to know which of three places an
 * agent lives in before they can find it. The list is paged and searched on the
 * server; the page and its size live in the URL (`usePagedList`).
 */
export const AgentsList = () => {
  const { t } = useTranslation('agents')
  const navigate = useOpenRoute()
  const { token } = useAuthSession()
  const [query, setQuery] = useState('')
  // Typing narrows the list without a request per keystroke; the trimmed text
  // is what the server filters by, so a trailing space does not empty the list.
  const search = useDebouncedValue(query, 200).trim()
  const active = !useOverlayLayerCovered()
  const list = useAgentList(search, active)
  const isPending = list.query.isPending
  // Agents → Admin is the owning surface for deleting an agent (Rule zero: it
  // is where a person already stands when the question arises). The row draws
  // the control only for an agent they may edit; this owns the confirmation and
  // the failure message.
  const [pendingDelete, setPendingDelete] = useState<AgentListRow | null>(null)
  const scroll = useScrollMemory('agents:list')

  return (
    <div className="settings-page agents-admin-home flex h-full flex-col">
      <ScreenHeader
        actions={[{
          icon: 'plus',
          id: 'new-agent',
          label: t('list.newAgent'),
          onSelect: () => void navigate('/admin/agents/new'),
          primary: true,
          priority: 100,
        }]}
        title={t('list.title')}
      />
      <AgentsHomeTabs />

      <div
        className="admin-page-body admin-content-page-body min-h-0 flex-1 overflow-y-auto px-0"
        onScroll={scroll.onScroll}
        ref={scroll.ref}
      >
        <div className="settings-panel-content flex flex-col gap-4">
          <p className="text-sm text-[color:var(--tx3)]" data-testid="agents-list-note">
            {t('list.description')}
          </p>
          <div className="flex max-w-[32rem]">
            <CatalogueSearchInput
              ariaLabel={t('list.searchLabel')}
              clearLabel={t('list.clearSearch')}
              onChange={setQuery}
              placeholder={t('list.searchPlaceholder')}
              testIdPrefix="agents"
              value={query}
            />
          </div>
          <AgentsTable
            agents={list.items}
            emptyMessage={search ? t('list.emptySearch', { query: search }) : t('list.empty')}
            isLoading={isPending}
            onDelete={(agent) => {
              setPendingDelete(agent)
            }}
            onOpen={(agentId) => void navigate(`/admin/agents/${agentId}`)}
            token={token}
          />
        </div>
      </div>

      <AgentDeleteDialog key={pendingDelete?.id ?? 'none'} agent={pendingDelete}
        onClose={() => setPendingDelete(null)} />

      {/* Always visible: an empty or single-page list keeps its size control,
          and the table above it does not grow and shrink as pages change. */}
      <PageFooter><PaginationFooter {...list} /></PageFooter>
    </div>
  )
}
