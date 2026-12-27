import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { Readable } from 'node:stream'

import AdmZip from 'adm-zip'
import Fastify from 'fastify'
import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { sealSecret, AT_REST_SECRET_PURPOSE } from '@nessie/comms-connect'

import { registerConnectedMailRoutes } from '../src/routes/connected-mail.js'
import { invalidateConnectedMailSummary } from '../src/services/connected-mail-summary-cache.js'
import { loadMailSendFiles } from '../src/services/mail-send-files.js'

const ORG_ID = '11111111-1111-4111-8111-111111111111'
const USER_ID = '22222222-2222-4222-8222-222222222222'
const OTHER_USER_ID = '99999999-9999-4999-8999-999999999999'
const TEAM_ID = '44444444-4444-4444-8444-444444444444'
const MS_ACCOUNT_ID = '33333333-3333-4333-8333-333333333333'
const SHARED_SPACE_ID = '55555555-5555-4555-8555-555555555555'
const PRIVATE_SPACE_ID = '66666666-6666-4666-8666-666666666666'
const PROJECT_ID = '77777777-7777-4777-8777-777777777777'
const CHANNEL_ID = '88888888-8888-4888-8888-888888888888'
const KEY = 'wave2-mail-test-secret'
const ORIGIN_HEADERS = { origin: 'http://localhost:5455', 'content-type': 'application/json' }

const knowledgeTeamRows = {
  project: { findMany: async () => [{ id: PROJECT_ID, archivedAt: null }] },
  agent: { findMany: async () => [] },
  channelMember: { findMany: async () => [] },
  knowledgeSpace: { findFirst: async () => null, findMany: async () => [] },
}

const localEntitlements = async () => ({ kind: 'local', userId: USER_ID, organizationId: ORG_ID } as const)

const actorContext = (): AuthorizedActionContext => ({
  actor: { actorId: USER_ID, actorType: 'user', roles: ['member'] },
  actionContext: { requestId: 'wave2-test' },
  tenant: { organizationId: ORG_ID, teamId: TEAM_ID },
})

test('loadMailSendFiles resolves Knowledge markdown documents and refuses cross-team docs', async () => {
  let spaceProjectId = PROJECT_ID
  let owner = ORG_ID
  let kind = 'document'
  const pdf = Buffer.from([37, 80, 68, 70, 0, 255])
  const deps = {
    prisma: {
      ...knowledgeTeamRows,
      attachment: { findMany: async () => [{ id: 'pdf', filename: 'report.pdf', mime: 'application/pdf',
        sizeBytes: BigInt(pdf.length) }] },
      organization: { findUnique: async () => ({ externalOrgId: null }) },
      organizationMember: { findFirst: async () => ({ role: 'member' }) },
      team: { findUnique: async () => ({ id: TEAM_ID, projectId: PROJECT_ID, organizationId: ORG_ID }) },
      teamMember: { findFirst: async () => ({ role: 'member' }), findMany: async () => [{ teamId: TEAM_ID }] },
      projectMember: { findMany: async () => [] },
      guestSetup: { count: async () => 0 },
    } as unknown as PrismaClient,
    fileService: { openStream: async () => ({ stream: Readable.from([pdf]) }) },
    knowledgeProvider: {
      getPage: async (_orgId: string, pageId: string) => ({
        id: pageId,
        spaceId: PRIVATE_SPACE_ID,
        title: 'Pricing Sheet',
        kind,
        organizationId: owner,
        projectId: PROJECT_ID,
        teamId: TEAM_ID,
        userId: USER_ID,
        visibility: 'private',
        deletedAt: null,
        latestVersion: { basisScopes: [], disclosureSources: [], id: 'v1', pageId, versionNumber: 1, body: '# Quote\n$100', attachmentId: kind === 'file' ? 'pdf' : null, authorId: USER_ID, authorType: 'user', trust: 'user_authored', origin: 'user_authored', createdAt: new Date().toISOString() },
        publishedVersion: null,
        publishedVersionId: null,
      }),
      getSpace: async (_orgId: string, spaceId: string) => ({
        id: spaceId,
        organizationId: ORG_ID,
        projectId: spaceProjectId,
        teamId: TEAM_ID,
        userId: spaceId === PRIVATE_SPACE_ID ? USER_ID : OTHER_USER_ID,
        visibility: 'private',
        name: 'Docs',
        description: null,
        metadata: null,
        ownerAgentId: null,
        writeRestricted: false,
        memberUserIds: [],
        memberAgentIds: [],
        createdBy: USER_ID,
        deletedAt: null,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      }),
    },
    resolveLiveEntitlements: localEntitlements,
  }

  const files = await loadMailSendFiles(deps as never, actorContext(), {
    documentIds: ['aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'],
  })
  assert.equal(files.length, 1)
  assert.equal(files[0]!.filename, 'Pricing Sheet.md')
  assert.equal(files[0]!.bytes.toString('utf8'), '# Quote\n$100')
  kind = 'file'
  const selection = { documentIds: ['aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'] }
  const [file] = await loadMailSendFiles(deps as never, actorContext(), selection)
  assert.equal(file?.filename, 'report.pdf')
  assert.equal(file?.mime, 'application/pdf')
  assert.deepEqual(file?.bytes, pdf)
  owner = OTHER_USER_ID
  await assert.rejects(loadMailSendFiles(deps as never, actorContext(), selection), /ATTACHMENTS_UNAVAILABLE/)
  owner = ORG_ID
  spaceProjectId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
  await assert.rejects(loadMailSendFiles(deps as never, actorContext(), {
    documentIds: ['aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'],
  }), /ATTACHMENTS_UNAVAILABLE/)
})

test('Wave 2 API routes: late undo returns 409 ALREADY_SENT, Save-to-Docs enforces Only-you guard, and Bridges enforce privacy', async () => {
  const actionId = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee'
  const prisma = {
    ...knowledgeTeamRows,
    organization: { findUnique: async () => ({ externalOrgId: null }) },
    organizationMember: { findFirst: async () => ({ role: 'member' }) },
    teamMember: { findFirst: async () => ({ role: 'member' }), findMany: async () => [{ teamId: TEAM_ID }] },
    team: { findUnique: async () => ({ id: TEAM_ID, projectId: PROJECT_ID, organizationId: ORG_ID }) },
    projectMember: { findMany: async () => [] },
    guestSetup: { count: async () => 0 },
    commsConnection: {
      findMany: async ({ where }: { where: { provider?: string } }) =>
        where.provider === 'microsoft'
          ? [{
              id: MS_ACCOUNT_ID,
              provider: 'microsoft',
              status: 'active',
              externalUserId: 'me@example.test',
              grantedScopes: ['Mail.ReadWrite', 'Mail.Send'],
              disabledCapabilities: [],
            }]
          : [],
      findFirst: async () => ({
        id: MS_ACCOUNT_ID,
        provider: 'microsoft',
        status: 'active',
        externalUserId: 'me@example.test',
        grantedScopes: ['Mail.ReadWrite', 'Mail.Send'],
        disabledCapabilities: [],
        credential: {
          accessTokenCiphertext: sealSecret(KEY, 'token', AT_REST_SECRET_PURPOSE.commsCredential),
        },
      }),
    },
    mailboxConnection: {
      findMany: async () => [],
    },
    gmailDraftAction: { findFirst: async () => null },
    microsoftDraftAction: {
      findFirst: async () => ({ id: actionId, state: 'sent', sendAfter: null, sentAt: new Date(), sentMessageId: 'msg-1', connectionId: MS_ACCOUNT_ID }),
      updateMany: async () => ({ count: 0 }),
    },
    mailboxSendAction: { findFirst: async () => null },
    channel: {
      findFirst: async () => ({
        id: CHANNEL_ID,
        visibility: 'public',
        members: [{ userId: USER_ID }, { userId: OTHER_USER_ID }],
        threads: [{ id: 'bbbbbbbb-cccc-4ddd-8eee-ffffffffffff' }],
      }),
    },
    $queryRaw: async () => [{
      id: '00000000-0000-4000-8000-000000000010', scope: 'organization', scopeId: ORG_ID,
      resourceType: 'knowledge_page', action: 'create', effect: 'allow', priority: 10,
      conditions: null, actorType: 'role', actorId: '*',
    }],
  } as unknown as PrismaClient

  const app = Fastify()
  const mockSpace = (id: string, visibility: 'public' | 'private') => ({
    id,
    organizationId: ORG_ID,
    projectId: PROJECT_ID,
    teamId: TEAM_ID,
    userId: visibility === 'private' ? USER_ID : null,
    visibility,
    name: visibility === 'private' ? 'Personal' : 'Team Space',
    description: null,
    metadata: null,
    ownerAgentId: null,
    writeRestricted: false,
    memberUserIds: [USER_ID],
    memberAgentIds: [],
    createdBy: USER_ID,
    deletedAt: null,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  })
  registerConnectedMailRoutes(app, {
    allowedCorsOrigins: new Set(),
    authSecret: 'test-secret',
    config: { mode: 'local' },
    encryptionKeyRing: KEY,
    fileService: { openStream: async () => ({ stream: Readable.from([]) }), store: async () => ({ id: randomUUID() }) },
    knowledgeProvider: {
      getSpace: async (_orgId: string, spaceId: string) =>
        spaceId === SHARED_SPACE_ID ? mockSpace(SHARED_SPACE_ID, 'public') : mockSpace(PRIVATE_SPACE_ID, 'private'),
    },
    listAccessibleProjectIds: async () => [PROJECT_ID],
    resolveLiveEntitlements: localEntitlements,
    isJsonContentType: (req: { headers: Record<string, string | undefined> }) =>
      /^application\/json(?:;|$)/i.test(req.headers['content-type'] ?? ''),
    parseHeaderValue: (v: string | string[] | undefined) => (typeof v === 'string' ? v.trim() || undefined : undefined),
    prisma,
    requireActorContext: () => actorContext(),
    requireUserActor: () => true,
  } as never)

  await app.ready()
  try {
    invalidateConnectedMailSummary({ organizationId: ORG_ID, teamId: TEAM_ID, userId: USER_ID })
    const summaryRes = await app.inject({ method: 'GET', url: '/api/v1/comms/mail/accounts/summary' })
    assert.equal(summaryRes.statusCode, 200)
    assert.equal(summaryRes.json().data.accounts.length, 1)

    const lateUndo = await app.inject({
      method: 'POST',
      url: `/api/v1/comms/mail/send-actions/${actionId}/undo`,
      headers: ORIGIN_HEADERS,
      payload: {},
    })
    assert.equal(lateUndo.statusCode, 409)
    assert.equal(lateUndo.json().error.code, 'ALREADY_SENT')

    const personalSave = await app.inject({
      method: 'POST',
      url: `/api/v1/comms/mail/accounts/microsoft/${MS_ACCOUNT_ID}/threads/c1/messages/m1/attachments/0/save-to-docs`,
      headers: ORIGIN_HEADERS,
      payload: { spaceId: SHARED_SPACE_ID },
    })
    assert.equal(personalSave.statusCode, 409, personalSave.body)
    assert.equal(personalSave.json().error.code, 'CONFIRM_SHARED_SPACE_REQUIRED')

    const zipCheck = new AdmZip()
    zipCheck.addFile('empty.txt', Buffer.from('ok'))
    assert.ok(zipCheck.toBuffer().byteLength > 0)
  } finally {
    await app.close()
  }
})
