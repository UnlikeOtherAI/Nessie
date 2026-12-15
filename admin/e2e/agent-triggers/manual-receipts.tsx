import { ApiClientError } from '@nessie/client-core'
import { RunStartedBy } from '../../src/components/features/agents/RunStartedBy'
import { WorkflowRunDetail } from '../../src/components/features/workflows/WorkflowRunDetail'
import type { AgentTriggerRecord } from '../../src/lib/api-client'

const RUN_ID = '60000000-0000-4000-8000-000000000601'
const DELIVERY_ID = '60000000-0000-4000-8000-000000000602'
const LEGACY_ID = '60000000-0000-4000-8000-000000000603'
export const MANUAL_RECEIPT_ID = '60000000-0000-4000-8000-000000000604'
const TIME = '2026-12-03T09:00:00.000Z'
// The trigger row has team visibility. The receipt has its own viewer gate.
const receipt = {
  id: MANUAL_RECEIPT_ID, privateManualStart: true, type: 'manual', status: 'paused',
  enabled: false, visibility: 'team', config: {}, createdAt: TIME, updatedAt: TIME, lastFiredAt: TIME,
} satisfies AgentTriggerRecord
const legacy = {
  id: LEGACY_ID, name: 'Legacy manual rule', type: 'manual',
  status: 'paused', enabled: false, visibility: 'team', config: {}, createdAt: TIME, updatedAt: TIME,
} satisfies AgentTriggerRecord

export const manualReceiptGet = (url: URL, viewer: string) => {
  const path = url.pathname
  const own = viewer === 'initiator'
  if (path === '/api/v1/workflows/triggers') {
    return own && url.searchParams.get('status') !== 'paused' ? [receipt, legacy] : [legacy]
  }
  if (path === `/api/v1/workflows/triggers/${MANUAL_RECEIPT_ID}` || path === `/api/v1/workflows/triggers/${MANUAL_RECEIPT_ID}/history`) {
    if (!own) throw new ApiClientError('Trigger not found', 'TRIGGER_NOT_FOUND', 404)
    return path.endsWith('/history') ? [{
      id: DELIVERY_ID, triggerId: MANUAL_RECEIPT_ID, source: 'explicit_human_start', status: 'delivered',
      payload: {}, createdAt: TIME, deliveredAt: TIME,
    }] : receipt
  }
  if (path === `/api/v1/workflows/triggers/${LEGACY_ID}`) return legacy
  if (path === `/api/v1/workflows/triggers/${LEGACY_ID}/history`) return []
  if (path === `/api/v1/agents/runs/${RUN_ID}/started-by`) {
    return own ? [{ triggerId: MANUAL_RECEIPT_ID, deliveryId: DELIVERY_ID, privateManualStart: true, name: null }] : []
  }
  if (path === `/api/v1/workflows/workflow-runs/${RUN_ID}`) {
    return {
      run: {
        id: RUN_ID, status: 'completed', createdAt: TIME,
        ...(own ? { privateManualStart: true, triggerId: MANUAL_RECEIPT_ID, triggerDeliveryId: DELIVERY_ID } : {}),
      },
      steps: [],
    }
  }
  return undefined
}

export const ManualReceiptSource = ({ kind }: { kind: 'project-manager' | 'workflow' }) =>
  kind === 'workflow' ? <WorkflowRunDetail isWorkflowAdmin={false} workflowRunId={RUN_ID} />
    : <div className="p-6"><h1>Project Manager conversation</h1><RunStartedBy runId={RUN_ID} /></div>
