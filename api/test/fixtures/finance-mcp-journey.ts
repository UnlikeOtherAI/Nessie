import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { join, resolve } from 'node:path'
import { Readable } from 'node:stream'
import type { TestContext } from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'
import Fastify from 'fastify'
import { Client } from 'pg'
import type { AgentAccessScope } from '@prisma/client'
import { loadConfig } from '@nessie/config'
import { attributionFromActorContext, type HumanAuthorityAdmission, type HumanAuthorityScope } from '@nessie/runtime'
import { AuthorizedActionContextSchema, FinanceDraftContentSchema } from '@nessie/schemas'
import { seedPairedBooks } from '../finance-books-paired-fixture.js'
import { nativeReadFixture } from '../finance-native-read.fixture.js'
import { nativeReadCommercialContent } from '../finance-native-read-evidence.fixture.js'
import { finalizeFixtureInvoice, ticketStatement } from '../finance-native-custody.fixture.js'
import { financeFixtureLifecycle } from '../finance-native-fixture-files.js'
import type { FinanceNativeMutationResult } from '@nessie/schemas'
import type { FinanceNativeLegalFinalize } from '@nessie/schemas/finance-native-legal'
import { createFinanceHumanAuthority } from '../finance-authority.fixture.js'
import { createMcpFinanceRuntime } from '../../src/mcp/finance-runtime.js'
import { createRequestHelpers } from '../../src/lib/request-helpers.js'
import { registerGlobalAuthHook } from '../../src/lib/global-auth-hook.js'
import { requireSuperAdmin } from '../../src/lib/super-admin.js'
import { sendApiError } from '../../src/lib/api.js'
import { registerFinanceBooksRoutes } from '../../src/routes/finance-books.js'
import { registerFinanceCashRoutes } from '../../src/routes/finance-cash.js'
import { registerPolicyRoutes } from '../../src/routes/policy.js'
import { registerFinanceClientRoutes } from '../../src/routes/finance-clients.js'
import { financeReviewedFor } from '../../src/routes/finance-native-composition.js'
import { registerFinanceDraftRoutes } from '../../src/routes/finance-drafts.js'
import { registerGeneralLedgerRoutes } from '../../src/routes/finance-general-ledger.js'
import { registerFinanceNativeRoutes } from '../../src/routes/finance-native.js'
import { registerMcpEndpointRoutes } from '../../src/routes/mcp-endpoint.js'
import type { RouteDeps } from '../../src/routes/types.js'
import { createFinanceDraftService } from '../../src/services/finance-drafts/service.js'
import { mintAgentAccessCredential } from '../../src/services/mcp-agent/agent-credential.js'
import { createPolicyRule } from '../../src/services/policy-rules.js'
import { linkTaskAttachments, removeTaskAttachment } from '../../src/services/task-attachments.js'
import { taskActorFromContext } from '../../src/services/task-labels.js'
import { issueJourneySession, journeyLifetime, registerFinanceJourneyBrowser } from './finance-journey-session.js'
import { journeyRecipient, openFinanceJourneyMailbox } from './finance-journey-mail.js'
import { financeMcpAuthorityDiagnostics } from './finance-mcp-authority-diagnostics.js'

/**
 * A local companion for the Finance MCP endpoint: the production authentication
 * hook, MCP endpoint and Finance routes over loopback HTTP, a disposable
 * PostgreSQL database holding synthetic invoices, a credit, a settlement and an
 * allocation, a synthetic CRM and UnlikeOtherAI boundary, and credentials minted
 * by the production writer. Bearer tokens stay in memory or an owner-only file.
 */

const loopback = '127.0.0.1'
const repo = fileURLToPath(new URL('../../..', import.meta.url))
export const financeMcpDbAvailable = Boolean(process.env.DATABASE_URL
  && /^\/clients_finance_journey(?:_[a-z0-9]+)*$/.test(new URL(process.env.DATABASE_URL).pathname))

export const FINANCE_MCP_CREDENTIALS = {
  full: ['finance_read', 'finance_write', 'clients_read'],
  readOnly: ['finance_read'],
  noFinance: ['clients_read', 'boards_read'],
  sibling: ['finance_read', 'finance_write', 'clients_read'],
} as const satisfies Record<string, readonly AgentAccessScope[]>
export type FinanceMcpCredential = keyof typeof FINANCE_MCP_CREDENTIALS

const freePort = () => new Promise<number>((done, failed) => {
  const server = createServer()
  server.once('error', failed)
  server.listen(0, loopback, () => {
    const address = server.address()
    server.close(() => typeof address === 'object' && address ? done(address.port) : failed(new Error('No port')))
  })
})

type Cleanup = (work: () => unknown) => void

type FinanceMcpFixtureOptions = {
  port?: number
  browserOrigin?: string
  cashOnly?: boolean
  withBooks?: boolean
  withSuccessor?: boolean
  localMailbox?: boolean
}
type CompanionOptions = FinanceMcpFixtureOptions & { documentsOnly?: boolean }
type NativeFixture = Awaited<ReturnType<typeof nativeReadFixture>>

async function seedNativeDocuments(native: NativeFixture) {
  const invoice = await native.invoice()
  const credit = await native.credit(invoice, ['10.00', '2.00', '12.00'])
  const settlement = await native.settlement('50.00')
  const allocation = await native.allocate(invoice.id, settlement.id, '50.00')
  return { invoiceId: invoice.id, draftId: invoice.request.draftId,
    creditId: credit.id, settlementId: settlement.id, allocationId: allocation.id }
}

type NativeSeed = typeof seedNativeDocuments

const openCompanion = async (options: CompanionOptions, after: Cleanup,
  seed: NativeSeed | undefined, country: 'GB' | 'CZ') => {
  assert.ok(financeMcpDbAvailable && new URL(process.env.DATABASE_URL!).hostname === loopback,
    'The Finance MCP companion requires an exclusive loopback clients_finance_journey database')
  assert.ok(!process.env.CI && process.env.NODE_ENV !== 'production', 'The Finance MCP companion is local-only')
  const lifetime = { after } as unknown as TestContext
  // Registered first so it runs last, even when removing the synthetic organization is refused.
  let disconnect: (() => Promise<void>) | undefined
  after(() => disconnect?.())
  const contact = options.localMailbox ? { id: 'finance-mcp-recipient', name: 'Synthetic accounts',
    email: journeyRecipient } : undefined
  const native = await nativeReadFixture(lifetime, true, { authorityLifetimeSeconds: journeyLifetime,
    transactionTimeoutMs: options.withSuccessor ? 30_000 : undefined,
    journeyContact: contact, connectionLimit: options.documentsOnly ? 3 : undefined }, country)
  const { f, files } = native
  const { prisma, org, team, sibling, state } = f
  disconnect = () => prisma.$disconnect()
  const actor = state.actor
  const userId = actor.actor.actorId

  const diagnostics = financeMcpAuthorityDiagnostics()
  if (options.documentsOnly) diagnostics.instrument(f.human.admission)
  const documents = seed && await seed(native)
  function seededDocuments() {
    assert.ok(documents, 'Seeded native documents require the complete Finance companion')
    return documents
  }

  const grants = {
    finance_cash: ['view', 'edit', 'create', 'link', 'revoke'], finance_draft: ['view', 'create', 'edit', 'revoke'],
    finance_issuer: ['view'], finance_invoice: ['view'], finance_credit: ['view'],
    finance_settlement: ['view', 'create', 'link', 'revoke'],
    finance_forecast: ['view'],
  } as const
  const allow = (teamId: string, resourceType: keyof typeof grants, action: string) => createPolicyRule(prisma, {
    organizationId: org.id, scope: 'team', scopeId: teamId, resourceType, action: action as 'view',
    effect: 'allow', createdBy: userId, bindings: [{ actorType: 'user', actorId: userId }],
  })
  await allow(team.id, 'finance_issuer', 'admin')
  if (!options.documentsOnly) {
    for (const action of grants.finance_cash) await allow(team.id, 'finance_cash', action)
    for (const action of ['create', 'link', 'revoke']) await allow(team.id, 'finance_settlement', action)
    for (const action of ['edit', 'assign']) await allow(team.id, 'finance_invoice', action)
  }
  const siblingGrants = options.documentsOnly ? ['finance_issuer', 'finance_invoice', 'finance_credit'] as const
    : Object.keys(grants) as (keyof typeof grants)[]
  if (options.documentsOnly) await allow(sibling.id, 'finance_draft', 'view')
  for (const resourceType of siblingGrants)
    for (const action of grants[resourceType]) await allow(sibling.id, resourceType, action)

  const books = options.withBooks
    ? await seedPairedBooks(prisma, org.id, team.id, userId, f.serviceDeps.encryptionKeyRing) : undefined
  if (books) {
    for (const teamId of [team.id, sibling.id]) {
      for (const action of ['view', 'admin'] as const) await createPolicyRule(prisma, {
        organizationId: org.id, scope: 'team', scopeId: teamId, resourceType: 'finance_books', action,
        effect: 'allow', createdBy: userId, bindings: [{ actorType: 'user', actorId: userId }],
      })
    }
  }

  // The sibling team is a second selected team with its own captured sign-in.
  const siblingSource = AuthorizedActionContextSchema.parse({ actor: actor.actor,
    tenant: { organizationId: org.id, teamId: sibling.id }, actionContext: { requestId: randomUUID(),
      uoaTeamRoles: actor.actionContext.uoaTeamRoles,
      uoaIdentity: { ...actor.actionContext.uoaIdentity!, teamId: sibling.externalTeamId! } } })
  const externalTeams = [team.externalTeamId!, sibling.externalTeamId!]
  const siblingAuthority = await createFinanceHumanAuthority(prisma, siblingSource, externalTeams, journeyLifetime)
  after(siblingAuthority.close)
  if (options.documentsOnly) diagnostics.instrument(siblingAuthority.admission)
  const makeSuccessor = async () => {
    const user = await prisma.user.create({ data: { uoaSub: 'finance-successor-' + randomUUID(), superAdmin: true } })
    after(() => prisma.user.deleteMany({ where: { id: user.id } }))
    const source = AuthorizedActionContextSchema.parse({ ...actor, actor: { ...actor.actor, actorId: user.id },
      actionContext: { ...actor.actionContext, uoaIdentity: { ...actor.actionContext.uoaIdentity!,
        subject: user.uoaSub!, tokenVersion: user.tokenVersion } } })
    const human = await createFinanceHumanAuthority(prisma, source, externalTeams, journeyLifetime)
    after(human.close)
    return { userId: user.id, human }
  }
  const successor = options.withSuccessor ? await makeSuccessor() : undefined
  const pick = (scope: HumanAuthorityScope) => {
    const id = scope.uoaIdentity?.assuranceCredentialId
    if (successor && id === successor.human.identity.assuranceCredentialId) return successor.human.admission
    return id === siblingAuthority.identity.assuranceCredentialId ? siblingAuthority.admission : f.human.admission
  }
  const humanAuthority: HumanAuthorityAdmission = Object.assign(
    (scope: HumanAuthorityScope) => pick(scope)(scope), {
      assuranceResolver: f.human.admission.assuranceResolver,
      prepare: ((scope, prepareOptions) => pick(scope).prepare(scope, prepareOptions)
      ) as HumanAuthorityAdmission['prepare'],
      consume: ((db, scope, receipt) => pick(scope).consume(db, scope, receipt)
      ) as HumanAuthorityAdmission['consume'],
    })
  // The controlled UnlikeOtherAI answer for a credential's team admission.
  const authorize = async () => ({ status: 'allowed' as const, role: 'member' as const,
    teamRoles: Object.fromEntries(externalTeams.map(id => [id, 'member'])), externalTeamIds: externalTeams })

  const port = options.port ?? await freePort()
  const origin = `http://${loopback}:${port}`
  const adminOrigin = options.browserOrigin ?? `http://${loopback}:1`
  const browser = new URL(adminOrigin)
  assert.ok(browser.hostname === loopback && browser.protocol === 'http:' && browser.origin === adminOrigin,
    'The Finance browser fixture must use an exact loopback HTTP origin')
  const { session, secret, authenticate } = await issueJourneySession(f,
    successor ? { admission: humanAuthority } : undefined)
  const successorSession = successor && await issueJourneySession(f,
    { ...successor, secret, admission: humanAuthority })
  const base = loadConfig({ argv: [], env: { NESSIE_API_PUBLIC_URL: origin } })
  const config = { ...base, mode: 'hosted' as const,
    integrations: { ...base.integrations, deepCrmMcpUrl: f.serviceDeps.deepCrm.mcpUrl } }
  const rateLimiter = { guard: async () => ({ allowed: true as const }) }
  const deps = { prisma, config, authSecret: secret, encryptionKeyRing: f.serviceDeps.encryptionKeyRing,
    allowedCorsOrigins: new Set([adminOrigin]), fileService: files, humanAuthority, authorizeUoa: authorize,
    uoaAssuranceResolver: f.human.admission.assuranceResolver, rateLimiter, sharedModelClient: null,
    personDisplays: { invalidateOrganization() {}, async resolve() { return [] } },
    realtimeHub: { publishWs: async () => {} },
    ...createRequestHelpers(prisma, humanAuthority),
    requireActorContext: (request: { actorContext?: unknown }, reply: Parameters<typeof sendApiError>[0]) => {
      if (request.actorContext) return request.actorContext
      sendApiError(reply, 401, 'AUTH_REQUIRED', 'Authentication required')
      return null
    },
    requireUserActor: () => true,
    requireSuperAdmin: requireSuperAdmin.bind(null, prisma),
    parseHeaderValue: (value?: string) => value?.trim() || undefined,
    isJsonContentType: (request: { headers: Record<string, unknown> }) =>
      /^application\/json(;|$)/i.test(String(request.headers['content-type'] ?? '')),
  } as unknown as RouteDeps
  const mailDirectory = resolve(repo, '.artifacts', 'finance-mcp')
  if (contact) await mkdir(mailDirectory, { recursive: true })
  const mailbox = contact ? await openFinanceJourneyMailbox({ prisma, organizationId: org.id, teamId: team.id,
    localPath: await mkdtemp(join(mailDirectory, 'smtp-')), encryption: f.serviceDeps.encryptionKeyRing }) : undefined
  if (mailbox) after(mailbox.close)
  let app: ReturnType<typeof Fastify> | undefined
  const startApi = async () => {
    const server = Fastify({ bodyLimit: 16 * 1024 * 1024 })
    app = server
    registerGlobalAuthHook(server, { authenticateRequest: authenticate, authorizeUoaRequest: authorize, config, prisma,
      rateLimiter })
    const drafts = createFinanceDraftService({ prisma, fileService: files, clients: f.service,
      crmEndpoint: f.serviceDeps.deepCrm.mcpUrl })
    const canonical = financeReviewedFor(f.serviceDeps, files,
      mailbox?.mail ?? { encryptionSecret: f.serviceDeps.encryptionKeyRing })
    const reviewed = options.documentsOnly ? { ...canonical, lifecycle: { ...canonical.lifecycle,
      reviewInvoice: (...args: Parameters<typeof canonical.lifecycle.reviewInvoice>) =>
        diagnostics.observe('canonical invoice review', () => canonical.lifecycle.reviewInvoice(...args)),
      record: (...args: Parameters<typeof canonical.lifecycle.record>) =>
        diagnostics.observe('canonical evidence record', () => canonical.lifecycle.record(...args)),
      finalize: (...args: Parameters<typeof canonical.lifecycle.finalize>) =>
        diagnostics.observe('canonical document finalize', () => canonical.lifecycle.finalize(...args)),
    } } : canonical
    if (options.browserOrigin) registerFinanceJourneyBrowser(server, f, session, port)
    registerFinanceCashRoutes(server, deps, () => reviewed.settlements, () => reviewed.lifecycle,
      () => reviewed.delivery, () => reviewed.association)
    if (books) registerFinanceBooksRoutes(server, deps, books.service)
    if (options.withSuccessor) registerPolicyRoutes(server, deps)
    registerFinanceClientRoutes(server, deps, f.service)
    registerFinanceDraftRoutes(server, deps, drafts)
    registerGeneralLedgerRoutes(server, deps)
    registerFinanceNativeRoutes(server, deps, { reviewed: () => reviewed, delivery: () => reviewed.delivery })
    registerMcpEndpointRoutes(server, deps, undefined, null, createMcpFinanceRuntime(deps, server.log, {
      clients: () => f.service, drafts: () => drafts, reviewed: () => reviewed,
      association: () => reviewed.association, appUrl: async () => adminOrigin,
    }))
    await server.listen({ host: loopback, port })
  }
  after(() => app?.close())
  await startApi()
  const restartApi = async () => {
    await app?.close()
    await startApi()
  }
  const mintCredential = (name: string, scopes: readonly AgentAccessScope[], other = false) =>
    mintAgentAccessCredential(prisma, { label: 'Finance MCP companion ' + name, userId,
      organizationId: org.id, teamId: other ? sibling.id : team.id,
      projectId: (other ? sibling.projectId : team.projectId)!, scopes: [...scopes],
      uoaIdentity: other ? siblingAuthority.identity : f.human.identity }, authorize)
  const names = Object.keys(FINANCE_MCP_CREDENTIALS) as FinanceMcpCredential[]
  const tokens = {} as Record<FinanceMcpCredential, string>
  const credentialIds = {} as Record<FinanceMcpCredential, string>
  for (const name of names) {
    const minted = await mintCredential(name, FINANCE_MCP_CREDENTIALS[name], name === 'sibling')
    tokens[name] = minted.token
    credentialIds[name] = minted.credential.id
  }

  /** The signed-in person using the real Finance routes, as the Finance screen does. */
  const signed = (token: string) => async (method: 'GET' | 'POST' | 'PUT' | 'DELETE', path: string, body?: unknown) => {
    const response = await fetch(origin + path, { method, signal: AbortSignal.timeout(60_000), headers: {
      authorization: 'Bearer ' + token, origin: adminOrigin,
      ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
    const text = await response.text()
    return { status: response.status, body: text ? JSON.parse(text) as Record<string, unknown> : null }
  }
  const person = signed(session.token)
  const recoveryPerson = successor && successorSession ? {
    userId: successor.userId,
    person: signed(successorSession.session.token),
    credential: await mintAgentAccessCredential(prisma, { label: 'Finance recovery companion', userId: successor.userId,
      organizationId: org.id, teamId: team.id, projectId: team.projectId!, scopes: ['finance_read'],
      uoaIdentity: successor.human.identity }, authorize),
  } : undefined
  const cash = async (command: Record<string, unknown>) => {
    const answer = await person('POST', '/api/v1/finance/cash', { key: randomUUID(), command })
    assert.equal(answer.status, 200, 'The fixture person could not seed the cash book')
    return (answer.body as { data: { resultId: string } }).data.resultId
  }
  const cashFixture = options.documentsOnly ? null : {
    accountId: await cash({ action: 'account', name: 'Fixture current account', date: '2026-01-01',
      opening: { currency: 'GBP', amount: '1000.00' } }),
    supplierId: await cash({ action: 'supplier', name: 'Fixture stationer', reference: 'FX-1' }),
  }

  // A ticket file the person may read, to link as draft evidence.
  const project = await prisma.project.create({ data: { organizationId: org.id, teamId: team.id,
    name: 'Finance MCP evidence' } })
  await prisma.projectMember.create({ data: { projectId: project.id, userId, role: 'member' } })
  const ticket = await prisma.task.create({ data: { organizationId: org.id, projectId: project.id,
    title: 'Work acceptance', ownerUserId: userId, createdByUserId: userId } })
  const storeTicketEvidence = async (filename: string, mime: string, bytes: Buffer) => {
    const { attachment } = await files.store({ organizationId: org.id, uploaderId: userId,
      attribution: attributionFromActorContext(actor), scope: { projectId: project.id, teamId: team.id },
      filename, mime, computeDigest: true, body: Readable.from([bytes]) })
    const linked = await linkTaskAttachments(prisma, taskActorFromContext(actor),
      { taskId: ticket.id, attachmentIds: [attachment.id] })
    assert.ok('attachments' in linked, 'The evidence file must be linked through the ordinary ticket writer')
    return { ticketId: ticket.id, attachmentId: attachment.id }
  }
  const evidence = await storeTicketEvidence('work-acceptance.txt', 'text/plain',
    Buffer.from('Harbour Studio accepted the fixture work.\n'))
  const removeTicketEvidence = (attachmentId: string) =>
    removeTaskAttachment(prisma, taskActorFromContext(actor), { taskId: ticket.id, attachmentId })

  const invoiceInput = (value: string, date: string) => {
    const request = f.request('record-1', value)
    const content = nativeReadCommercialContent(request.content, date, true, country === 'CZ' ? 'CZK' : 'GBP', country)
    return { ...request, content: contact ? FinanceDraftContentSchema.parse({ ...content,
      deliveryContact: { role: 'person', reference: { ...f.reference, nativeObjectId: state.personObjectId,
        nativeRecordId: contact.id }, name: { value: contact.name, source: { kind: 'entered' } },
      email: { value: contact.email, source: { kind: 'entered' } } } }) : content }
  }
  const prepareLegalFixture = (kind: 'invoice' | 'credit', documentId: string,
    finalizeVia: (command: FinanceNativeLegalFinalize) => Promise<FinanceNativeMutationResult>,
    recordVia?: Parameters<typeof finalizeFixtureInvoice>[0]['recordVia'],
    artifactReceipt?: Parameters<typeof finalizeFixtureInvoice>[0]['artifactReceipt']) =>
    finalizeFixtureInvoice({ prisma, files, actor, kind, ledgerId: native.ledgerId, documentId,
      lifecycle: financeFixtureLifecycle(f.serviceDeps, files), finalizeVia, recordVia, ticketId: ticket.id, format: 'pdf',
      locale: country === 'CZ' ? 'cs-CZ' : 'en-GB', artifactReceipt })
  const storeLegalOriginal = (statement: Parameters<typeof ticketStatement>[4]) =>
    ticketStatement(prisma, files, actor, ticket.id, statement)

  /** Hold the audit chain so a test can end access while an answer waits to be recorded. */
  const lockAudit = async () => {
    const holder = new Client({ connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 3000 })
    await holder.connect()
    await holder.query('BEGIN')
    await holder.query('LOCK TABLE audit_logs IN EXCLUSIVE MODE')
    const pid = (await holder.query<{ pid: number }>('SELECT pg_backend_pid() AS pid')).rows[0]!.pid
    return {
      blocked: async () => {
        for (let attempt = 0; attempt < 600; attempt++) {
          const waiting = await prisma.$queryRaw<{ n: bigint }[]>`SELECT count(*) AS n FROM pg_stat_activity
            WHERE ${pid}::int = ANY(pg_blocking_pids(pid))`
          if (waiting[0]!.n > 0n) return
          await new Promise(done => setTimeout(done, 50))
        }
        throw new Error('No answer reached the held audit chain')
      },
      release: async () => { try { await holder.query('COMMIT') } finally { await holder.end() } },
    }
  }

  return { origin, mcpUrl: origin + '/mcp', adminOrigin, organizationId: org.id, teamId: team.id, books,
    siblingTeamId: sibling.id, tokens, credentialIds, browserToken: session.token, person, cashFixture,
    restartApi, recoveryPerson, ledgerId: native.ledgerId,
    get invoiceId() { return seededDocuments().invoiceId },
    get draftId() { return seededDocuments().draftId },
    get creditId() { return seededDocuments().creditId },
    get settlementId() { return seededDocuments().settlementId },
    get allocationId() { return seededDocuments().allocationId },
    companyObjectId: state.companyObjectId, personObjectId: state.personObjectId,
    invoiceInput, prepareLegalFixture, storeLegalOriginal, mailbox, issuer: native.issuer,
    invoiceSeries: native.invoiceSeries,
    creditSeries: native.creditSeries,
    evidence, storeTicketEvidence, removeTicketEvidence, mintCredential,
    draftContent: f.content, debtorReference: f.reference, crmState: state, prisma, files,
    authorize, humanAuthority, lockAudit, diagnostics,
    setSiblingAuthorityClock: (now: number | null) => {
      siblingAuthority.state.now = now
      siblingAuthority.state.uoaNow = now
    },
    revoke: (name: FinanceMcpCredential) => prisma.agentAccessCredential.update({
      where: { id: credentialIds[name] }, data: { revokedAt: new Date() } }) }
}

/** Everything opened is closed again, including after a failure part-way through setup. */
const openFixture = async (options: CompanionOptions, seed: NativeSeed | undefined, country: 'GB' | 'CZ') => {
  const cleanups: (() => unknown)[] = []
  const close = async () => {
    // Newest first: the server, then the databases and files it served. Synthetic history is partly
    // immutable and the database disposable, so a refused delete is not a failure.
    for (const work of cleanups.splice(0).reverse()) await Promise.resolve().then(work).catch(() => undefined)
  }
  try {
    const opened = await openCompanion(options, work => { cleanups.push(work) }, seed, country)
    return Object.assign(opened, { close })
  } catch (error) {
    await close()
    throw error
  }
}
export const openFinanceMcpFixture = async (options: FinanceMcpFixtureOptions = {}) => {
  const fixture = await openFixture(options, options.cashOnly ? undefined : seedNativeDocuments, 'GB')
  assert.ok(fixture.cashFixture)
  // Copy the cash identifiers without reading the lazy native document identifiers.
  return Object.assign(fixture, fixture.cashFixture)
}
export const openFinanceMcpDocumentFixture = (country: 'GB' | 'CZ' = 'GB',
  options: Pick<FinanceMcpFixtureOptions, 'localMailbox'> = {}) =>
  openFixture({ ...options, documentsOnly: true }, undefined, country)

const main = async () => {
  const port = Number(process.env.NESSIE_API_PORT)
  assert.ok(Number.isInteger(port) && port > 1024, 'Set NESSIE_API_PORT to a dedicated loopback port')
  const browserOrigin = process.env.FINANCE_MCP_ADMIN_ORIGIN
  const fixture = await openFinanceMcpFixture({ port, browserOrigin })
  await mkdir(resolve(repo, '.artifacts', 'finance-mcp'), { recursive: true })
  const directory = await mkdtemp(resolve(repo, '.artifacts', 'finance-mcp', 'run-'))
  const connectionFile = join(directory, 'connection.json')
  const { mcpUrl, tokens, credentialIds, browserToken, teamId, siblingTeamId, accountId, ledgerId } = fixture
  await writeFile(connectionFile, JSON.stringify({ mcpUrl, tokens, credentialIds, browserToken }, null, 2),
    { mode: 0o600 })
  process.stdout.write('FINANCE_MCP_READY ' + JSON.stringify({ mcpUrl, connectionFile, teamId, siblingTeamId,
    accountId, ledgerId, ...(browserOrigin ? { browserUrl: browserOrigin + '/api/finance-journey/start' } : {}) }) + '\n')
  await new Promise<void>(done => {
    process.once('SIGINT', done)
    process.once('SIGTERM', done)
  })
  await fixture.close()
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await main()
