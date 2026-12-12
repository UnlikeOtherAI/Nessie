import type { AgentStoreMineRow } from '@nessie/schemas'
import { agentListingHref, agentPublishHref } from './agent-store-view'

/**
 * What a row of Yours says and where its one action goes. A row's state is the
 * open version's when there is one — that is the thing waiting on the person —
 * and the listing's otherwise.
 */
export type MineRowState =
  | 'draft'
  | 'preparing'
  | 'attention'
  | 'ready'
  | 'failed'
  | 'in_review'
  | 'changes_requested'
  | 'listed_team'
  | 'listed_organization'
  | 'listed_global'
  | 'rejected'
  | 'withdrawn'
  | 'removed'

export const mineRowState = (row: AgentStoreMineRow): MineRowState => {
  const open = row.openVersion
  if (open) {
    if (open.status === 'preparing') return 'preparing'
    if (open.status === 'failed') return 'failed'
    if (open.status === 'in_review') return 'in_review'
    if (open.status === 'changes_requested') return 'changes_requested'
    if (open.status === 'draft') return open.toFix + open.toDecide > 0 ? 'attention' : 'ready'
  }
  if (row.status === 'listed') {
    if (row.audience === 'global') return 'listed_global'
    return row.audience === 'organization' ? 'listed_organization' : 'listed_team'
  }
  if (row.status === 'withdrawn') return 'withdrawn'
  if (row.status === 'removed') return 'removed'
  // Never published and nothing open: its one version was rejected or discarded.
  return row.note ? 'rejected' : 'draft'
}

/** States whose next move is in the publish flow rather than on the listing's page. */
const CONTINUES: ReadonlySet<MineRowState> = new Set(['draft', 'attention', 'ready', 'changes_requested'])

export const mineRowAction = (
  row: AgentStoreMineRow,
  state: MineRowState,
): { href: string; kind: 'continue' | 'open' } =>
  CONTINUES.has(state) && row.agentId && row.openVersion
    ? { href: agentPublishHref(row.agentId), kind: 'continue' }
    : { href: agentListingHref(row.slug), kind: 'open' }
