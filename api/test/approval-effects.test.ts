import assert from 'node:assert/strict'
import test from 'node:test'

import type { AuthorizedActionContext } from '@nessie/schemas'
import { runApprovalEffect } from '../src/services/approval-effects.js'

const organizationId = '00000000-0000-4000-8000-000000000001'
const projectId = '00000000-0000-4000-8000-000000000002'
const pageId = '00000000-0000-4000-8000-000000000005'
const versionId = '00000000-0000-4000-8000-000000000006'
const staleVersionId = '00000000-0000-4000-8000-000000000007'
const spaceId = '00000000-0000-4000-8000-000000000004'

const actorContext: AuthorizedActionContext = {
  actor: { actorType: 'user', actorId: 'user-1', roles: ['owner'] },
  tenant: { organizationId, projectId, teamId: projectId },
  actionContext: { requestId: 'req-effect-test' },
}

// Successful publication, including audit and replay, uses real PostgreSQL in mcp-publish-approval.test.ts.
const page = {
  id: pageId, spaceId, revision: 1, status: 'draft', labels: [],
  versions: [{ id: versionId, createdAt: new Date(), basisScopes: [], disclosureSources: [] }],
  publishedVersion: null, createdAt: new Date(), updatedAt: new Date(),
}
const readPage = (row: typeof page | null) => ({ knowledgePage: { findFirst: async () => row } })

test('runApprovalEffect refuses an unrecognised action loudly instead of faking success', async () => {
  // The failure this pins: a misspelled action used to land in `default:
  // return {}`, so the human approved and NOTHING happened, successfully,
  // with no error. An unrecognised action must throw — the resolve route's
  // catch records the failure on the approval's note — and only an action
  // declared in EFFECT_FREE_APPROVAL_ACTIONS may quietly do nothing.
  await assert.rejects(
    () => runApprovalEffect(
      {} as never,
      { id: 'approval-1', action: 'knowledge.page.publsh', context: {} },
      actorContext,
    ),
    /not recognised/,
  )
})

test('runApprovalEffect refuses to publish a stale draft (newer version since the request)', async () => {
  const result = await runApprovalEffect(
    readPage(page) as never,
    {
      id: 'approval-1',
      action: 'knowledge.page.publish.v2',
      context: { pageId, versionId: staleVersionId, revision: 1, spaceId, title: 'Runbook' },
    },
    actorContext,
  )

  assert.match(result.note ?? '', /draft or location changed/)
})

test('legacy approvals require a fresh review even when their latest version is still present', async () => {
  const result = await runApprovalEffect(
    {} as never,
    { id: 'approval-1', action: 'knowledge.page.publish', context: { pageId, spaceId, versionId, revision: 1, title: 'Runbook' } },
    actorContext,
  )
  assert.match(result.note ?? '', /request publication again/)
})

test('a v2 request missing its reviewed revision requires a new request', async () => {
  const result = await runApprovalEffect({} as never, {
    id: 'approval-1', action: 'knowledge.page.publish.v2', context: { pageId, spaceId, versionId },
  }, actorContext)
  assert.match(result.note ?? '', /incomplete draft reference/)
})

test('runApprovalEffect reports a missing page without throwing', async () => {
  const result = await runApprovalEffect(
    readPage(null) as never,
    {
      id: 'approval-1',
      action: 'knowledge.page.publish.v2',
      context: { pageId, versionId, revision: 1, spaceId, title: 'Runbook' },
    },
    actorContext,
  )

  assert.equal(result.note, 'page no longer exists')
})
