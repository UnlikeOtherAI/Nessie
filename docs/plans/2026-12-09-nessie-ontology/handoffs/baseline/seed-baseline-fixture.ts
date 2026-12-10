/**
 * Ontology step 0 baseline: the synthetic fixture (README.md in this folder).
 *
 * Copy this folder to <baseline checkout>/api/scripts/ontology-baseline/ and run
 * from <baseline checkout>/api with the API's own environment:
 *
 *   node --env-file-if-exists=../.env --import tsx scripts/ontology-baseline/seed-baseline-fixture.ts
 *
 * It refuses unless DATABASE_URL is on loopback and names exactly
 * BASELINE_DATABASE_NAME, the checkout is a8aa75e0ba, and the database holds no
 * organisation or user yet (the bootstrap writer's own rule, api/src/db/seed.ts:189).
 * Every row is written by the product's own writer at the baseline, or by a
 * Prisma model whose fields were checked against api/prisma/schema.prisma at
 * a8aa75e0ba. All data is synthetic. Passwords go to credentials.json (0600) in
 * BASELINE_OUT_DIR, never to stdout. `--check-only` runs the guards and stops.
 */
import { execFileSync } from 'node:child_process'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { Readable } from 'node:stream'
import { fileURLToPath } from 'node:url'

import { PrismaClient } from '@prisma/client'
import { loadConfig } from '@nessie/config'
import { createNativeKnowledgeProvider } from '@nessie/knowledge'
import { createFileService, getStorage } from '@nessie/runtime'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import {
  bindAgentToChannel, createAgentRecord, createChannelForUser, createProjectInTransaction, createProjectTask,
  createTaskComment, ensureDefaultThread, intakeCommsWebMessage, linkTaskAttachments, setCommsEndpointAgentAccess,
} from '@nessie/team-admin'

import { hashPassword } from '../../src/auth/password.js'
import { seedBootstrapRecords } from '../../src/db/seed.js'
import { createWebsiteChat } from '../../src/services/comms/website-chat/lifecycle.js'
import { createUserForOrganization } from '../../src/services/users.js'

const SCRIPT = 'seed-baseline-fixture'
const PROTOCOL = 'ontology-step0-baseline/v1'
const EXPECTED_REVISION = 'a8aa75e0ba16b5f2e92d32f3c5a95e99d4870b12'
const LOOPBACK = new Set(['127.0.0.1', 'localhost', '::1', '[::1]'])

const fail = (message: string): never => {
  console.error(`${SCRIPT}: ${message}`)
  process.exit(2)
}

const databaseGuard = () => {
  const raw = process.env.DATABASE_URL?.trim()
  if (!raw) return fail('DATABASE_URL is not set')
  let url: URL
  try { url = new URL(raw) } catch { return fail('DATABASE_URL is not a URL') }
  if (!['postgres:', 'postgresql:'].includes(url.protocol)) fail('DATABASE_URL is not a postgres URL')
  if (!LOOPBACK.has(url.hostname)) fail(`database host must be loopback, not ${url.hostname}`)
  if (url.searchParams.has('host')) fail('DATABASE_URL must not redirect the host with ?host=')
  const name = decodeURIComponent(url.pathname.replace(/^\//, ''))
  const expected = process.env.BASELINE_DATABASE_NAME?.trim()
  if (!expected) fail('BASELINE_DATABASE_NAME is not set; name the fixture database explicitly')
  if (name !== expected) fail(`DATABASE_URL names "${name}", BASELINE_DATABASE_NAME is "${expected}"`)
  return { host: url.hostname, port: url.port || '5432', name }
}

const outputDirectory = (): string => {
  const raw = process.env.BASELINE_OUT_DIR?.trim()
  if (!raw || !isAbsolute(raw)) return fail('BASELINE_OUT_DIR must be an absolute path outside any git checkout')
  const root = resolve(raw)
  for (let at = root; ; at = dirname(at)) {
    if (existsSync(join(at, '.git'))) fail(`BASELINE_OUT_DIR ${root} is inside a git checkout (${at})`)
    if (dirname(at) === at) break
  }
  try { mkdirSync(root, { recursive: true }) } catch (error) {
    fail(`cannot create ${root}: ${error instanceof Error ? error.message : String(error)}`)
  }
  return root
}

const revisionGuard = (): string | null => {
  const checkout = process.env.BASELINE_CHECKOUT?.trim()
    || resolve(dirname(fileURLToPath(import.meta.url)), '../../..')
  let revision: string | null = null
  try {
    revision = execFileSync('git', ['-C', checkout, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
  } catch { revision = null }
  if (revision !== EXPECTED_REVISION && process.env.BASELINE_ALLOW_REVISION_MISMATCH !== '1') {
    fail(`checkout ${checkout} is at ${revision ?? 'an unknown revision'}, not ${EXPECTED_REVISION}`)
  }
  return revision
}

// --- Synthetic content -------------------------------------------------------

const SEARCH_TERM = 'reconciliation'
const OWNER = { email: 'baseline-owner@example.test', displayName: 'Olive Baseline' }
const MEMBER = { email: 'baseline-member@example.test', displayName: 'Mina Baseline' }
const CUSTOMER = { company: 'Kettleby Test Bakery', person: 'Pat Kettleby' }
const TICKET = {
  title: 'Fix rounding drift in the invoice export',
  purpose: 'Invoice totals in the CSV export differ from the ledger by a few pence on multi-line invoices.',
  detail: 'Line amounts are rounded before VAT is applied. Round once, after the total. '
    + 'Kettleby Test Bakery reported the drift on their December statement.',
}
const DOC_Y = 'Invoice export reconciliation guide'
const DOC_W = 'Invoice export field mapping'
const DOC_Z = 'December release checklist'
const html = (...paragraphs: string[]) => paragraphs.map((text) => `<p>${text}</p>`).join('')
const Y_VERSIONS = [
  html('How finance reconciles the monthly invoice export against the ledger.',
    'Step 1: export the CSV. Step 2: compare totals per invoice.'),
  html('How finance reconciles the monthly invoice export against the ledger.',
    'Step 1: export the CSV. Step 2: compare totals per invoice. Step 3: list any invoice that differs by more than 1p.',
    'Known issue: rounding drift on multi-line invoices (see the export ticket).'),
  html('How finance reconciles the monthly invoice export against the ledger.',
    'Step 1: export the CSV. Step 2: compare totals per invoice. Step 3: list any invoice that differs by more than 1p.',
    'Known issue: rounding drift on multi-line invoices (see the export ticket).',
    'December: the export will round once per invoice total. Finance and the Kettleby account owner must re-run '
      + 'the reconciliation after the fix ships.'),
]
const CHANNEL_MESSAGES = (member: string, owner: string) => [
  { userId: member, content: `Starting on "${TICKET.title}" today.` },
  { userId: owner, content: `Thanks. I updated "${DOC_Y}" with the December ${SEARCH_TERM} steps.` },
  { userId: member, content: 'Finance wants a heads-up before we change the export format.' },
  { userId: owner, content: `Agreed. Post here before release so finance can re-run the ${SEARCH_TERM}.` },
]

const main = async () => {
  const checkOnly = process.argv.includes('--check-only')
  const database = databaseGuard()
  const revision = revisionGuard()
  const out = outputDirectory()
  if (checkOnly) {
    console.log(JSON.stringify({ checkOnly: true, database, revision, out }, null, 2))
    return
  }
  const prisma = new PrismaClient()
  try {
    const [organizations, users] = await Promise.all([prisma.organization.count(), prisma.user.count()])
    if (organizations > 0 || users > 0) fail('the database already has organisations or users; use a fresh database')

    // Credentials first, so a seeded member is never left without its sign-in. Never printed.
    const ownerPassword = randomBytes(18).toString('base64url')
    const memberPassword = randomBytes(18).toString('base64url')
    const credentialsPath = join(out, 'credentials.json')
    writeFileSync(credentialsPath, `${JSON.stringify({
      owner: { email: OWNER.email, password: ownerPassword },
      member: { email: MEMBER.email, password: memberPassword },
    }, null, 2)}\n`, { mode: 0o600 })
    chmodSync(credentialsPath, 0o600)

    // 1. The install, its owner, organisation, project and team (api/src/db/seed.ts:172).
    const boot = await seedBootstrapRecords(prisma, {
      email: OWNER.email, displayName: OWNER.displayName, passwordHash: await hashPassword(ownerPassword),
    })
    const { organizationId, teamId } = boot
    const ownerId = boot.user.id

    // 2. The synthetic member: the writer behind POST /api/users (api/src/services/users.ts:257).
    const memberRecord = await createUserForOrganization(prisma, {
      displayName: MEMBER.displayName, email: MEMBER.email, organizationId,
      passwordHash: await hashPassword(memberPassword), projectId: boot.projectId, role: 'member', teamId,
    })
    const memberId: string = memberRecord.id

    // 3. A project with its default board (packages/team-admin/src/project-structure.ts:346).
    const project = await prisma.$transaction((tx) => createProjectInTransaction(tx, {
      memberUserIds: [memberId, ownerId], name: 'Invoice Export', organizationId, teamId, visibility: 'public',
    }))
    const board = await prisma.board.findFirstOrThrow({
      where: { projectId: project.id, isDefault: true, archivedAt: null }, select: { id: true, name: true },
    })

    // 4. A protected channel with both people and a few messages.
    const channel = await createChannelForUser(prisma, {
      isOrganizationAdmin: false, label: 'invoice-export', organizationId, projectId: project.id,
      selectedTeamId: teamId, teamId, userId: memberId, visibility: 'protected',
    })
    if (!channel) return fail('createChannelForUser refused the channel')
    await prisma.channelMember.create({ data: { channelId: channel.id, userId: ownerId } })
    const threadId = await ensureDefaultThread(prisma, channel.id)
    const messageIds: string[] = []
    for (const message of CHANNEL_MESSAGES(memberId, ownerId)) {
      const row = await prisma.message.create({
        data: { content: message.content, role: 'user', threadId, userId: message.userId }, select: { id: true },
      })
      messageIds.push(row.id)
    }

    // 5. Documents. No embedding hook is wired, so no model call is queued (version-events.ts:57-91).
    const knowledge = createNativeKnowledgeProvider(prisma)
    const scope = { organizationId, projectId: project.id, teamId }
    const space = await knowledge.createSpace({
      ...scope, createdBy: memberId, name: 'Invoice Export docs', visibility: 'project',
    })
    const page = (title: string, authorId: string, body: string) => knowledge.createPage({
      ...scope, authorId, authorType: 'user', body, createdBy: authorId, inferenceOrigin: null, spaceId: space.id, title,
    })
    const docY = await page(DOC_Y, memberId, Y_VERSIONS[0]!)
    for (const [index, body] of Y_VERSIONS.slice(1).entries()) {
      const authorId = index === 0 ? ownerId : memberId
      const updated = await knowledge.updatePage(docY.id, {
        authorId, authorType: 'user', body, changeComment: `Revision ${index + 2}`, organizationId,
      })
      if (!updated) fail(`updatePage returned nothing for ${DOC_Y}`)
    }
    const docW = await page(DOC_W, memberId, html('Column-by-column mapping of the invoice export CSV.',
      'amount_net, vat, amount_gross: gross is rounded once per invoice.'))
    const docZ = await page(DOC_Z, ownerId, html('Before the December export release:',
      `Re-run the steps in <a data-kb-page-id="${docY.id}">${DOC_Y}</a> and tell finance.`))
    const versions = await prisma.knowledgePageVersion.findMany({
      where: { pageId: docY.id }, orderBy: { versionNumber: 'asc' },
      select: { id: true, versionNumber: true, authorId: true, createdAt: true },
    })
    if (versions.length !== 3) fail(`${DOC_Y} has ${versions.length} versions, expected 3`)
    const backlinks = await prisma.knowledgePageLink.count({ where: { sourcePageId: docZ.id, targetPageId: docY.id } })
    if (backlinks !== 1) fail(`expected 1 wikilink from "${DOC_Z}" to "${DOC_Y}", found ${backlinks}`)

    // 6. Ticket X, not an epic, on the default board (packages/team-admin/src/project-tasks.ts:181).
    const actorContext = AuthorizedActionContextSchema.parse({
      actor: { actorType: 'user', actorId: memberId, roles: ['member'] },
      tenant: { organizationId, projectId: boot.projectId, teamId }, actionContext: { requestId: randomUUID() },
    })
    const ticket = await createProjectTask(prisma, {
      actorContext, assigneeUserId: ownerId, createdByUserId: memberId, detail: TICKET.detail, organizationId,
      priority: 'high', projectId: project.id, purpose: TICKET.purpose, title: TICKET.title,
      assignmentMember: async (userId) => Boolean(await prisma.teamMember.findFirst({
        where: { teamId, userId }, select: { id: true } })),
    })
    if ('error' in ticket) return fail(`createProjectTask refused: ${ticket.error}`)
    const memberActor = { isOrganizationAdmin: false, organizationId, teamId, userId: memberId }
    const ownerActor = { isOrganizationAdmin: true, organizationId, teamId, userId: ownerId }
    const commentIds: string[] = []
    for (const [actor, body] of [
      [memberActor, `Reproduced with the attached CSV. The steps in "${DOC_Y}" show the drift on 3 of 40 invoices.`],
      [ownerActor, 'Finance needs this before the 18 December close. I told Kettleby Test Bakery we would ship by Friday.'],
    ] as const) {
      const result = await createTaskComment(prisma, actor, { body, taskId: ticket.id })
      if (!('comment' in result)) return fail(`createTaskComment refused: ${JSON.stringify(result)}`)
      commentIds.push(result.comment.id)
    }
    const config = loadConfig()
    const files = createFileService({
      maxUploadBytes: config.storage.maxUploadBytes, prisma, storage: getStorage(config.storage),
      signedDownloadMinBytes: config.storage.signedDownloadMinBytes,
    })
    const csv = 'invoice,lines,ledger_total,export_total\nINV-1001,3,120.01,120.02\nINV-1002,5,88.40,88.39\n'
    const stored = await files.store({
      attribution: { actorId: memberId, organizationId, projectId: project.id, teamId, userId: memberId },
      body: Readable.from([Buffer.from(csv, 'utf8')]), filename: 'rounding-examples.csv', mime: 'text/csv',
      organizationId, scope: { projectId: project.id, teamId }, uploaderId: memberId,
    })
    const linked = await linkTaskAttachments(prisma, memberActor, { attachmentIds: [stored.attachment.id], taskId: ticket.id })
    if ('error' in linked || linked.attachments.length !== 1) fail('linkTaskAttachments did not link the file')
    // Two linked documents. Model `TaskDocumentLink` (schema.prisma:10530); the route's writer
    // (task-document-links.ts:100) needs the API's knowledge viewer, so its audit row is not written.
    await prisma.taskDocumentLink.createMany({ data: [
      { createdBy: memberId, pageId: docY.id, taskId: ticket.id },
      { createdBy: memberId, pageId: docW.id, taskId: ticket.id },
    ] })

    // 7. One ordinary agent, owned by the member and bound to the channel.
    const agent = await createAgentRecord(prisma, {
      name: 'Ledger Lark', organizationId, ownerUserId: memberId, projectId: project.id,
      role: 'Assistant for the Invoice Export project', teamId, visibility: 'team',
    })
    await bindAgentToChannel(prisma, { agentId: agent.id, channelId: channel.id, organizationId, userId: memberId })

    // 8. Question D substitute: a website-chat Clients conversation holding a promise. A CRM deal
    // needs DeepCRM, which a local install does not have (README "Substitutions").
    const { endpointId } = await createWebsiteChat(prisma, {
      actorUserId: memberId, chat: { label: 'Website chat' }, organizationId, teamId,
    })
    const hour = 60 * 60 * 1000
    const startedAt = Date.now() - 3 * hour
    const opened = await intakeCommsWebMessage(prisma, {
      endpointId, kind: 'start', now: new Date(startedAt),
      text: 'Hi, our December statement export is a few pence out on multi-line invoices. Can you fix it before '
        + 'our 18 December close? We also need a credit note for the difference.',
      tokenHash: createHash('sha256').update(randomBytes(32)).digest('hex'),
      visitor: { name: `${CUSTOMER.person} (${CUSTOMER.company})`, pageUrl: 'https://shop.example.test/support',
        visitorId: randomUUID() },
    })
    if (opened.outcome === 'refused') return fail(`website chat intake refused: ${opened.code}`)
    const promise = await prisma.commsMessage.create({ data: {
      authorUserId: memberId, body: 'Thanks Pat. We have reproduced the rounding drift. We promise a fixed export by '
        + 'Friday 18 December and a credit note for the difference on your next statement.',
      conversationId: opened.conversationId, deliveryState: 'sent', dispatchedAt: new Date(startedAt + hour),
      kind: 'outbound', occurredAt: new Date(startedAt + hour), streamId: opened.streamId,
    }, select: { id: true } })
    const followUp = await intakeCommsWebMessage(prisma, {
      clientId: randomUUID(), conversationId: opened.conversationId, endpointId, kind: 'message',
      now: new Date(startedAt + 2 * hour), text: 'Great, thank you. Please confirm the credit note amount when you can.',
      visitorRowId: opened.visitorRowId,
    })
    if (followUp.outcome === 'refused') return fail(`website chat follow-up refused: ${followUp.code}`)
    // The agent reads that channel the way a manager adds it (comms-endpoint-agents.ts:113), mode `read`.
    let clientsAgentAccess: Record<string, unknown>
    try {
      clientsAgentAccess = await setCommsEndpointAgentAccess(prisma, {
        actorUserId: memberId, agentId: agent.id, endpointId, mode: 'read', organizationId,
      })
    } catch (error) {
      clientsAgentAccess = { agentId: agent.id, error: error instanceof Error ? error.message : String(error), mode: null }
      console.error(`${SCRIPT}: warning: the agent could not be added to the website chat; question D will show it`)
    }

    const fixture = {
      protocol: PROTOCOL, revision, seededAt: new Date().toISOString(), database,
      organizationId, teamId, homeProjectId: boot.projectId, searchTerm: SEARCH_TERM,
      users: { owner: { id: ownerId, ...OWNER }, member: { id: memberId, ...MEMBER } },
      project: { id: project.id, name: project.name, boardId: board.id, boardName: board.name },
      channel: { id: channel.id, label: channel.label, threadId, messageIds },
      ticket: { id: ticket.id, title: TICKET.title, commentIds, attachmentId: stored.attachment.id,
        linkedPageIds: [docY.id, docW.id] },
      knowledge: {
        spaceId: space.id,
        documentY: { id: docY.id, title: DOC_Y, versions: versions.map((version) => ({
          id: version.id, number: version.versionNumber, authorId: version.authorId,
          createdAt: version.createdAt.toISOString() })) },
        documentW: { id: docW.id, title: DOC_W },
        backlinkSource: { id: docZ.id, title: DOC_Z },
      },
      agent: { id: agent.id, name: agent.name },
      clients: { endpointId, conversationId: opened.conversationId, customer: CUSTOMER,
        messageIds: [opened.messageId, promise.id, followUp.messageId], agentAccess: clientsAgentAccess },
      screens: {
        ticket: `/projects/${project.id}/board?task=${ticket.id}`,
        document: `/knowledge-base/spaces/${space.id}/items/${docY.id}`,
        channel: `/channels/${channel.id}`,
        clientConversation: `/comms/conversations/${opened.conversationId}`,
        agent: `/admin/agents/${agent.id}`,
      },
      substitutions: [{
        question: 'D', original: 'State of deal D and what was promised',
        substitute: `State of the ${CUSTOMER.company} website-chat conversation and what was promised`,
        reason: 'No local CRM store at a8aa75e0ba: DeepCRM is the only CRM store and a local team has no CRM authority.',
      }],
    }
    writeFileSync(join(out, 'fixture.json'), `${JSON.stringify(fixture, null, 2)}\n`)
    console.log(JSON.stringify(fixture, null, 2))
  } finally {
    await prisma.$disconnect()
  }
}

await main()
