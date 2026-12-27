import { ApiClientProvider, useApiClient, type ApiClient } from '@nessie/client-core'
import { useMemo, useState } from 'react'
import { ApprovalGate } from '../../src/components/features/channels/ApprovalGate'

const approvalId = '73000000-0000-4000-8000-000000000031'
const gate = { action: 'tool.invoke', approvalId, status: 'pending', toolName: 'gmail_draft_send' }
const requestPath = `/api/v1/workflows/approvals/${approvalId}`
const rulePath = '/api/v1/comms/gmail/send-grants/from-approval'
const draft = {
  approvalId, bcc: [], cc: [], expiresAt: '2099-01-01T12:00:00Z', externalDisclosureSources: [],
  mailboxAddress: 'sender@example.test', status: 'pending', subject: 'Delivery review',
  text: 'The delivery is scheduled for Friday.', to: ['recipient@example.test'],
}
type Held = { kind: 'rule' | 'decision'; finish: (ok: boolean) => void }

/** Hold each step separately. All mutations terminate inside this fixture. */
export const GmailApprovalFixture = () => {
  const base = useApiClient()
  const [held, setHeld] = useState<Held | null>(null)
  const [writes, setWrites] = useState<unknown[]>([])
  const client = useMemo(() => {
    let approval = { ...gate, id: approvalId, agentId: null, context: null }
    return {
      ...base,
      get: async (path: string) => {
        if (path === requestPath) return approval
        if (path === `/api/v1/comms/gmail/drafts/approvals/${approvalId}/draft`) return draft
        return base.get(path)
      },
      post: async (path: string, body: unknown) => {
        const kind = path === rulePath ? 'rule' : path === `${requestPath}/resolve` ? 'decision' : null
        if (!kind) throw new Error('Unexpected mock approval write')
        setWrites((previous) => [...previous, { kind, body }])
        const ok = await new Promise<boolean>((finish) => setHeld({ kind, finish }))
        if (!ok) throw new Error('Simulated rule refusal')
        if (kind === 'rule') return { id: 'mock-rule', expiresAt: null }
        approval = { ...approval, status: 'approved' }
        return approval
      },
    } as unknown as ApiClient
  }, [base])
  const complete = (ok: boolean) => {
    setHeld(null)
    held?.finish(ok)
  }
  return <ApiClientProvider client={client}>
    <ApprovalGate metadata={{ approvalGate: gate }} />
    {held && <div className="flex gap-2">
      {held.kind === 'rule' && <button onClick={() => complete(false)} type="button">Refuse mock rule</button>}
      <button onClick={() => complete(true)} type="button">Complete mock {held.kind}</button>
    </div>}
    <output data-testid="gmail-approval-writes" hidden>{JSON.stringify(writes)}</output>
  </ApiClientProvider>
}
