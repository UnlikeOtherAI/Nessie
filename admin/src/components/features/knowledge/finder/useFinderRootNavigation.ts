import { useCallback } from 'react'
import type { Dispatch } from 'react'
import type { NavigateOptions, To } from 'react-router-dom'
import type { KnowledgeRootSpace } from '@nessie/schemas'
import type { KnowledgeSelectedRoot, KnowledgeVirtualKind } from '../useKnowledgeNavigation'
import type { FinderRootRow } from './FinderRootColumn'
import type { FinderSelectionEvent } from './finder-selection'
import { useKnowledgeBack } from '../useKnowledgeBack'
import { TABLES_PATH } from '../../tables/paths'

type FinderRootKnowledge = {
  activeProductView?: string
  selectedRoot: KnowledgeSelectedRoot
  selectAgentSpace: (agentId: string, spaceId: string) => void
  selectProductView: (view: string) => void
  selectSpace: (spaceId: string) => void
  selectVirtual: (kind: KnowledgeVirtualKind | null) => void
}

const withFinderQuery = (path: string, search: string): string => {
  const current = new URLSearchParams(search)
  const retained = new URLSearchParams()
  for (const key of ['view', 'sort']) {
    const value = current.get(key)
    if (value) retained.set(key, value)
  }
  const query = retained.toString()
  return query ? `${path}?${query}` : path
}

/**
 * Owns the root directory's route state. Keeping this beside the directory
 * columns makes Agents -> agent home an explicit ancestry instead of a space
 * selection that happens to have arrived through a particular row.
 */
export const useFinderRootNavigation = (input: {
  dispatch: Dispatch<FinderSelectionEvent>
  knowledge: FinderRootKnowledge
  navigate: (to: To, options?: NavigateOptions) => void | Promise<void>
  orgScope: boolean
  search: string
}) => {
  const { dispatch, knowledge, navigate, orgScope, search } = input
  const agentsDirectoryOpen = knowledge.selectedRoot?.kind === 'agents'
    || knowledge.selectedRoot?.kind === 'agent-space'
  const selectedRootRowId = knowledge.activeProductView
    ? `view:${knowledge.activeProductView}`
    : knowledge.selectedRoot?.kind === 'latest'
      ? 'virtual:latest'
      : knowledge.selectedRoot?.kind === 'shared-with-me'
        ? 'virtual:shared'
        : agentsDirectoryOpen
          ? 'virtual:agents'
          : knowledge.selectedRoot?.kind === 'space'
            ? knowledge.selectedRoot.spaceId
            : undefined

  const openRootRow = useCallback((row: FinderRootRow) => {
    switch (row.kind) {
      case 'agents':
        knowledge.selectVirtual('agents')
        dispatch({ columnKey: 'virtual:agents', type: 'enterColumn' })
        return void navigate(withFinderQuery('/knowledge-base/agents', search))
      case 'latest':
        knowledge.selectVirtual('latest')
        dispatch({ columnKey: 'virtual:latest', type: 'enterColumn' })
        return void navigate(withFinderQuery('/knowledge-base/latest', search))
      case 'shared-with-me':
        knowledge.selectVirtual('shared-with-me')
        dispatch({ columnKey: 'virtual:shared-with-me', type: 'enterColumn' })
        return void navigate(withFinderQuery('/knowledge-base/shared-with-me', search))
      // Tables is a page of its own beside the Finder, not a column in it.
      case 'tables':
        return void navigate(TABLES_PATH)
      case 'space':
        knowledge.selectSpace(row.space.spaceId)
        dispatch({ columnKey: `space:${row.space.spaceId}`, type: 'enterColumn' })
        return
      case 'product-view':
        knowledge.selectProductView(row.view)
        dispatch({ type: 'clear' })
        return void navigate(withFinderQuery(
          `/knowledge-base/views/${encodeURIComponent(row.view)}`,
          search,
        ))
    }
  }, [dispatch, knowledge, navigate, search])

  const openAgentHome = useCallback((space: KnowledgeRootSpace) => {
    const agentId = space.ownerAgentId
    if (!agentId) return
    knowledge.selectAgentSpace(agentId, space.spaceId)
    dispatch({ columnKey: `space:${space.spaceId}`, type: 'enterColumn' })
    void navigate(withFinderQuery(`/knowledge-base/agents/${encodeURIComponent(agentId)}`, search))
  }, [dispatch, knowledge, navigate, search])

  const returnToSender = useKnowledgeBack()
  const backToRoot = useCallback(() => {
    if (returnToSender()) return
    knowledge.selectVirtual(null)
    dispatch({ columnKey: 'root', type: 'enterColumn' })
    void navigate(withFinderQuery('/knowledge-base', search))
  }, [dispatch, knowledge, navigate, returnToSender, search])
  const backToAgents = useCallback(() => {
    knowledge.selectVirtual('agents')
    dispatch({ columnKey: 'virtual:agents', type: 'enterColumn' })
    void navigate(withFinderQuery('/knowledge-base/agents', search))
  }, [dispatch, knowledge, navigate, search])

  return {
    agentsDirectoryOpen,
    backToAgents: orgScope && agentsDirectoryOpen ? backToAgents : undefined,
    backToRoot: orgScope ? backToRoot : undefined,
    openAgentHome,
    openRootRow,
    selectedRootRowId,
  }
}
