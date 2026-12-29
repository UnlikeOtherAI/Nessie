import { createRoot } from 'react-dom/client'
import { createRef, useState, type ReactNode } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { QueryClientProvider } from '@tanstack/react-query'
import { ApiClientError, ApiClientProvider, type ApiClient } from '@nessie/client-core'
import type { GoalView } from '@nessie/schemas'
import { initializeLocalization } from '../../src/i18n/i18n'
import { OutcomeJobMessage } from '../../src/components/features/channels/OutcomeJobMessage'
import { GoalControls } from '../../src/components/features/channels/GoalControls'
import { ChannelComposer } from '../../src/components/features/channels/ChannelComposer'
import { NO_MENTION_INVITE } from '../../src/components/features/channels/useMentionInviteGate'
import type { MentionInputHandle } from '../../src/components/shared/MentionInput'
import { TicketGoalControls } from '../../src/components/features/ticket-work/TicketGoalControls'
import { useGoalView } from '../../src/facades/outcome-jobs/goal-hooks'
import { useTaskTicketWork } from '../../src/facades/ticket-work/hooks'
import { createAdminQueryClient } from '../../src/providers/QueryProvider'
import { ToastProvider } from '../../src/providers/ToastProvider'
import '../../src/styles.css'

const id = '11111111-1111-4111-8111-111111111111'
const ticket = '22222222-2222-4222-8222-222222222222'
const revoked = '33333333-3333-4333-8333-333333333333'
const work = '44444444-4444-4444-8444-444444444444'
const params = new URLSearchParams(location.search)
const canEdit = params.get('viewer') !== 'reader'
let failActivation = params.get('scenario') === 'recovery'
let failRead = failActivation
let activated = false
const goals = new Map<string, GoalView>([id, ticket, revoked, work].map((key) => [key, {
  owner: { kind: key === ticket || key === work ? 'ticket_work' : 'outcome_job', id: key }, revision: 2,
  objective: key === revoked ? 'Goal assignment unavailable' : 'Explain eclipses',
  criteria: key === revoked ? [] : [{ id: 'answer', requirement: 'Explain lunar and solar eclipses', required: true }],
  state: 'active', blocker: key === revoked ? 'Assignment source access was revoked' : null,
  canPause: true, canResume: false, canStop: true,
}]))
declare global { interface Window { __goalPosts: Array<{ path: string; body: unknown }>;
  __goalComposerSends: Array<{ content: string; explicitGoalIntent: boolean }> } }
window.__goalPosts = []
window.__goalComposerSends = []
const mentionRef = createRef<MentionInputHandle>()
const client = {
  get: async (path: string) => {
    if (path === '/api/v1/tasks/example/work') return { records: [{ id: work, goalEnabled: activated }] }
    if (path.endsWith(`/ticket_work/${work}`) && failRead) {
      failRead = false
      throw new Error('Goal read failed once')
    }
    if (path.endsWith('/graph')) return null
    if (path.startsWith('/api/v1/agents/outcome-jobs/')) return { id, title: 'Explain eclipses', outcome: 'Old objective',
      status: 'working', goal: goals.get(id), accessBlocks: [], artifacts: [], profileDetails: [],
      canSaveTeam: false, canFinish: false, canStop: true }
    return goals.get(path.split('/').at(-1)!)
  },
  post: async (path: string, body: { action?: string; revision?: number } = {}) => {
    window.__goalPosts.push({ path, body })
    if (path.endsWith(`/ticket_work/${work}/activate`)) {
      if (failActivation) {
        failActivation = false
        throw new Error('Activation failed once')
      }
      activated = true
    }
    const key = path.endsWith('/activate') ? path.split('/').at(-2)! : path.split('/').at(-1)!
    const original = goals.get(key)!
    // Someone amends the assignment after it was read but before the first press.
    if (params.get('scenario') === 'revision' && body.action && original.revision === 2) {
      goals.set(key, { ...original, revision: 3, objective: 'Compare eclipse dates',
        criteria: [{ id: 'dates', requirement: 'Include the year', required: true }] })
    }
    const goal = goals.get(key)!
    if (body.action && body.revision !== goal.revision) {
      throw new ApiClientError('Goal revision changed', 'GOAL_REVISION_CHANGED', 409)
    }
    const state = body.action === 'pause' ? 'paused' : body.action === 'stop' ? 'cancelled' : 'active'
    const next = { ...goal, state, canPause: state === 'active', canResume: state === 'paused',
      canStop: state !== 'cancelled' }
    goals.set(key, next as GoalView)
    return next
  },
} as unknown as ApiClient
const cache = createAdminQueryClient()
cache.setDefaultOptions({ queries: { retry: false } })
const Case = ({ goalId }: { goalId: string }) => {
  const query = useGoalView({ kind: 'outcome_job', id: goalId }, true)
  return query.data ? <GoalControls goal={query.data} /> : null
}
const TicketActivation = () => {
  const record = useTaskTicketWork('example').data?.records[0]
  return record ? <section data-testid="ticket-activation"><h2>Activate a ticket goal</h2>
    <TicketGoalControls id={record.id} enabled={record.goalEnabled === true} canEdit={canEdit} />
  </section> : null
}

// Keep the signed-in session and query cache while the person leaves the cards
// and comes back. A full fixture reload would also reset the server's goals.
const GoalVisit = ({ children }: { children: ReactNode }) => {
  const [open, setOpen] = useState(true)
  if (!params.has('scenario')) return <>{children}</>
  return <>
    <button type="button" onClick={() => setOpen(!open)}>{open ? 'Leave goals' : 'Return to goals'}</button>
    {open ? children : null}
  </>
}

await initializeLocalization()
createRoot(document.getElementById('root')!).render(<MemoryRouter><ApiClientProvider client={client}>
  <QueryClientProvider client={cache}><ToastProvider><GoalVisit><main className="mx-auto grid max-w-xl gap-5 p-5">
    <h1 className="text-xl font-semibold">Conversation and ticket goals</h1>
    <section data-testid="conversation"><h2>Conversation goal</h2><OutcomeJobMessage metadata={{ outcomeJobId: id }} /></section>
    <section data-testid="revoked"><h2>Source access revoked</h2><Case goalId={revoked} /></section>
    <section data-testid="ticket"><h2>Ticket goal</h2><TicketGoalControls id={ticket} enabled canEdit={canEdit} /></section>
    <TicketActivation />
    <section data-testid="set-goal-composer"><h2>Set goal doorway</h2>
      <ChannelComposer canSetGoal mentionRef={mentionRef} mentionEntities={[]} placeholder="Ask"
        message="Find cake boxes" isSendPending={false} hasUnresolvedAttempt={false} sendError={null}
        attachments={{ staged: [], error: null, isUploading: false, attachmentIds: [],
          addFiles: () => undefined, removeStaged: () => undefined,
          clearStaged: () => undefined, restoreStaged: () => undefined }}
        onChangeMessage={() => undefined} onOversizePaste={() => undefined}
        onSubmitText={(content, _mentions, options) => window.__goalComposerSends.push({
          content, explicitGoalIntent: options?.explicitGoalIntent === true,
        })} onSubmitForm={() => undefined} onInsertHashSign={() => undefined}
        onInsertAtSign={() => undefined} onInsertEmoji={() => undefined}
        pendingAgentInvites={[]} invitingAgentId={null} inviteErrors={{}}
        onInvitePendingAgent={() => undefined} onDismissPendingAgent={() => undefined}
        secretCapture={null} onConfirmSecretCapture={async () => undefined}
        onDismissSecretCapture={() => undefined} mentionInvite={NO_MENTION_INVITE} />
    </section>
  </main></GoalVisit></ToastProvider></QueryClientProvider></ApiClientProvider></MemoryRouter>)
