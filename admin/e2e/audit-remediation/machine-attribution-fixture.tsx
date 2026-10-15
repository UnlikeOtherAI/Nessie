import { useState } from 'react'
import { ExecutorStandingAccessPanel } from '../../src/components/features/executors/ExecutorStandingAccessPanel'
import { ComputerSessionsTab } from '../../src/components/features/executors/home/ComputerSessionsTab'
import type { ComputerDetail, ComputerPageActions } from '../../src/components/features/executors/home/computer-page-model'

const params = new URLSearchParams(location.search)
const author = params.get('person') === 'null' ? null : params.get('person') ?? 'Žofie Černá 🍵'
const noAction = () => undefined
const at = '2026-10-15T00:00:00Z'

/** Existing computer surfaces, sharing the API's nullable policy-author presentation. */
export const MachineAttribution = () => {
  const [lastAction, setLastAction] = useState('')
  const actions: ComputerPageActions = { onCloseSession: (id) => setLastAction(`close:${id}`),
    onOpenSession: (id) => setLastAction(`watch:${id}`), onEndUse: noAction, onLifecycle: noAction,
    onRename: noAction, onReviewDraft: noAction, onSetAgent: noAction, onShare: noAction }
  const computer = { name: 'Studio', canCloseSessions: true, inUse: null, sessionsUnchecked: false,
    sessions: ['visible', 'hidden'].map((id) => ({ id, title: `Research ${id}`, agent: 'Research assistant',
      canClose: true, canOpen: true, closing: false, existing: false, program: 'Claude Code', reason: null,
      status: 'working', updatedAt: at, ticket: { author,
        href: id === 'visible' ? '/projects/project/board?task=task' : null,
        title: id === 'visible' ? 'Review checkout' : null } })) } as ComputerDetail
  return <div className="grid gap-8">
    <ExecutorStandingAccessPanel executorId="76000000-0000-4000-8000-000000000001" />
    <ComputerSessionsTab actions={actions} computer={computer} now={Date.parse(at)} pending={false} />
    <output aria-label="Last session action">{lastAction}</output>
  </div>
}
