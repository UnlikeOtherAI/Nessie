import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { mkdir, mkdtemp } from 'node:fs/promises'
import { resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { Readable } from 'node:stream'
import { fileURLToPath } from 'node:url'
import { FINANCE_NATIVE_NUMBERING_POLICY } from '@nessie/schemas/finance-native-rules'
import { nativeReadIssuer } from '../finance-native-read-evidence.fixture.js'
import { configureFinanceNativeIssuer, createFinanceNativeSeries } from '../../src/services/finance-native-core/index.js'
import { FinanceNativeLegalStatementSchema } from '@nessie/schemas/finance-native-legal'
import { FinanceDraftContentSchema } from '@nessie/schemas'
import { FINANCE_RECEIPT_MAX_BYTES } from '@nessie/schemas/finance-cash'
import { loadConfig } from '@nessie/config'
import { attributionFromActorContext, createFileService, getStorage } from '@nessie/runtime'
import type { LivePersonDisplayResolver } from '@nessie/team-admin'
import { createFinanceClientFixture } from '../finance-clients-fixture.js'
import { draftEntered } from '../finance-drafts-fixture.js'
import { createFinanceDraftService } from '../../src/services/finance-drafts/service.js'
import { createPolicyRule } from '../../src/services/policy-rules.js'
import { createRequestHelpers } from '../../src/lib/request-helpers.js'
import { registerTaskRoutes } from '../../src/routes/tasks.js'
import { registerTaskAttachmentRoutes } from '../../src/routes/task-attachments.js'
import { linkTaskAttachments } from '../../src/services/task-attachments.js'
import { taskActorFromContext } from '../../src/services/task-labels.js'
import { registerFinanceTermsRoutes } from '../../src/routes/finance-terms.js'
import { registerFinanceEntityRoutes } from '../../src/routes/finance-entities.js'
import { registerFinanceComplianceRoutes } from '../../src/routes/finance-compliance.js'
import { acceptFinanceTerms, getFinanceTermsStatus } from '../../src/services/finance-terms/service.js'
import { registerFinanceCashRoutes } from '../../src/routes/finance-cash.js'
import { registerFinanceTeamAccessRoutes } from '../../src/routes/finance-team-access.js'
import { registerGeneralLedgerRoutes } from '../../src/routes/finance-general-ledger.js'
import { registerFinanceClientRoutes } from '../../src/routes/finance-clients.js'
import { registerFinanceDraftRoutes } from '../../src/routes/finance-drafts.js'
import { financeReviewedFor } from '../../src/routes/finance-native-composition.js'
import { openFinanceJourneyMailbox, journeyRecipient } from './finance-journey-mail.js'
import { registerFinanceNativeRoutes } from '../../src/routes/finance-native.js'
import type { RouteDeps } from '../../src/routes/types.js'
import { installJourneySession, journeyLifetime } from './finance-journey-session.js'
import { registerTeamMembersRoutes } from '../../src/routes/team-members.js'
import { openJourneyRoster } from './finance-journey-roster.js'
import { createJourneyEmployee, createJourneyEmployeeAuthority, seedJourneyPayroll } from './finance-journey-payroll.js'
import { createRateLimiter } from '../../src/services/rate-limit.js'
import { installJourneyVerification } from './finance-journey-verification.js'
import { installJourneyAssistant } from './finance-journey-assistant.js'

const repo = fileURLToPath(new URL('../../..', import.meta.url))
const loopback = '127.0.0.1'
const exactPort = (value: string | undefined, name: string) => {
  assert.match(value ?? '', /^[1-9]\d{3,4}$/, name + ' must be set to a dedicated port')
  const port = Number(value)
  assert.ok(port >= 1024 && port < 65536, name + ' is outside the fixture port range')
  return port
}
const assertJourneyDatabase = () => {
  assert.ok(process.env.DATABASE_URL, 'Set DATABASE_URL to the dedicated migrated Finance journey database')
  const url = new URL(process.env.DATABASE_URL)
  assert.ok(['postgresql:', 'postgres:'].includes(url.protocol) && url.hostname === loopback
    && /^\/clients_finance_journey(?:_[a-z0-9]+)*$/.test(url.pathname),
  'Finance journey requires an exclusive loopback clients_finance_journey database')
}

const openFinanceJourney = async () => {
  assertJourneyDatabase()
  assert.ok(!process.env.CI && process.env.NODE_ENV !== 'production', 'Finance journey is local-only')
  const apiPort = exactPort(process.env.NESSIE_API_PORT, 'NESSIE_API_PORT')
  const adminPort = exactPort(process.env.NESSIE_ADMIN_PORT, 'NESSIE_ADMIN_PORT')
  assert.notEqual(apiPort, adminPort, 'Use separate API and admin ports for the fixture')
  const adminOrigin = `http://${loopback}:${adminPort}`
  const browserPort = process.env.FINANCE_JOURNEY_BROWSER_PORT === undefined ? adminPort
    : exactPort(process.env.FINANCE_JOURNEY_BROWSER_PORT, 'FINANCE_JOURNEY_BROWSER_PORT')
  assert.notEqual(browserPort, apiPort, 'Browse through the local admin proxy')
  const browserOrigin = `http://${loopback}:${browserPort}`
  await mkdir(resolve(repo, '.artifacts', 'finance-journey'), { recursive: true })
  const localPath = await mkdtemp(resolve(repo, '.artifacts', 'finance-journey', 'run-'))

  const contact = { id: 'finance-journey-recipient', name: 'Harbour accounts', email: journeyRecipient }
  const f = await createFinanceClientFixture({ mountRoutes: false, authorityLifetimeSeconds: journeyLifetime,
    journeyContact: contact })
  const { app, prisma, org, team, state } = f
  let employee: Awaited<ReturnType<typeof createJourneyEmployee>> | undefined
  let repeatHuman: Awaited<ReturnType<typeof createJourneyEmployeeAuthority>> | undefined
  let roster: ReturnType<typeof openJourneyRoster> | undefined
  let mailbox: Awaited<ReturnType<typeof openFinanceJourneyMailbox>> | undefined
  const close = async () => {
    try { await app.close() } finally {
      roster?.close()
      try { await mailbox?.close() } finally {
        try { await repeatHuman?.close() } finally {
          try { await employee?.human.close() } finally {
            try { await f.human.close() } finally { await prisma.$disconnect() }
          }
        }
      }
    }
    // Keep immutable Finance history and its original bytes available to inspect after the journey.
  }
  try {
    f.human.state.teamRoles[team.externalTeamId!] = 'admin'
    const actor = await f.human.admit()
    const userId = actor.actor.actorId
    const fileService = createFileService({ prisma, storage: getStorage({ provider: 'filesystem', localPath }),
      maxUploadBytes: FINANCE_RECEIPT_MAX_BYTES })
    const personDisplays: LivePersonDisplayResolver = {
      invalidateOrganization() {},
      async resolve(_prisma, input) {
        if (input.organizationId !== org.id || input.teamId !== team.id
          || input.identity?.subject !== f.human.identity.subject || !input.userIds.includes(userId)) return []
        return [{ userId, subject: f.human.identity.subject, displayName: 'Finance test operator',
          email: 'operator@finance.fixture.invalid', avatarUrl: null, lifecycle: 'active' }]
      },
    }
    employee = await createJourneyEmployee(f)
    // Both identities belong to this disposable loopback fixture. Exercise the same version and
    // language checks as the app before the journey creates its first sample payroll records.
    const uiLocale = process.env.FINANCE_JOURNEY_LANGUAGE ?? 'en-GB'
    for (const subject of [userId, employee.userId]) {
      const identity = { organizationId: org.id, userId: subject }
      const status = await getFinanceTermsStatus(prisma, { ...identity, locale: uiLocale })
      await acceptFinanceTerms(prisma, {
        ...identity, teamId: team.id, uiLocale, clientTimezone: 'UTC', surface: 'api',
        termsVersion: status.currentVersion, termsLanguage: status.document.language,
        termsContentSha256: status.termsContentSha256, scrolledToEnd: true,
        ipAddress: loopback, userAgent: 'Synthetic Finance journey fixture',
        acknowledgements: {
          notFinancialService: true, userResponsibleForVerificationAndFiling: true,
          aiMakesMistakesHumanReviewRequired: true, liabilityLimitsAccepted: true,
        },
      })
    }
    roster = openJourneyRoster(f.human, employee.human)
    const syntheticVerification = process.env.FINANCE_JOURNEY_SYNTHETIC_VERIFICATION === '1'
    if (syntheticVerification)
      repeatHuman = await createJourneyEmployeeAuthority(f, employee.userId, employee.human.identity.subject)
    const session = await installJourneySession(app, f, new Set([adminOrigin, browserOrigin]), employee, repeatHuman)
    const verification = repeatHuman ? await installJourneyVerification(f, employee, repeatHuman) : undefined
    // Receipt suggestions call whichever real model the environment names, and report none when it names none.
    const runtime = loadConfig()
    const mode = process.env.NESSIE_MODE === 'local' ? runtime.mode : session.config.mode
    const deps = { ...session, uoaAssuranceResolver: f.human.resolver, ...verification,
      payrollRosterTransport: roster.transport, fileService,
      config: { ...session.config, api: runtime.api, model: runtime.model, mode },
      rateLimiter: createRateLimiter(prisma),
      ...createRequestHelpers(prisma, f.human.admission), humanAuthority: f.human.admission,
      ledgerIdentity: null, sharedModelClient: null, personDisplays } as RouteDeps
    const draftService = createFinanceDraftService({ prisma, fileService, clients: f.service,
      crmEndpoint: f.serviceDeps.deepCrm.mcpUrl })
    registerFinanceTermsRoutes(app, deps)
    registerFinanceEntityRoutes(app, deps)
    registerFinanceComplianceRoutes(app, deps)
    registerFinanceClientRoutes(app, deps, f.service)
    registerFinanceDraftRoutes(app, deps, draftService)
    registerTeamMembersRoutes(app, deps, roster.transport)
    registerFinanceTeamAccessRoutes(app, deps, roster.transport)
    mailbox = await openFinanceJourneyMailbox({ prisma, organizationId: org.id, teamId: team.id, localPath,
      encryption: f.serviceDeps.encryptionKeyRing })
    const finance = financeReviewedFor(f.serviceDeps, fileService, mailbox.mail)
    registerFinanceNativeRoutes(app, deps, { reviewed: () => finance, delivery: () => finance.delivery })
    registerFinanceCashRoutes(app, deps, () => finance.settlements, () => finance.lifecycle,
      () => finance.delivery, () => finance.association)
    registerGeneralLedgerRoutes(app, deps)
    registerTaskRoutes(app, deps)
    registerTaskAttachmentRoutes(app, deps)
    const assistant = process.env.FINANCE_JOURNEY_MODEL_ORIGIN ? await installJourneyAssistant(app, deps,
      { f, browserOrigin, modelOrigin: process.env.FINANCE_JOURNEY_MODEL_ORIGIN, localPath }) : undefined

    const permissions = {
      finance_cash: ['view', 'create', 'edit', 'link', 'revoke', 'bind'],
      finance_draft: ['view', 'create', 'edit', 'revoke', 'admin'],
      finance_issuer: ['view', 'admin'],
      finance_invoice: ['view', 'create', 'edit', 'assign'],
      finance_credit: ['view', 'create'],
      finance_settlement: ['view', 'create', 'link', 'revoke'],
      finance_forecast: ['view', 'create'],
      finance_cash_recovery: ['view'],
      finance_payroll_setup: ['view', 'admin'],
      finance_payroll_people: ['view', 'create', 'edit'],
      finance_payroll_run: ['view', 'create', 'edit', 'approve', 'export'],
    } as const
    for (const resourceType of Object.keys(permissions) as (keyof typeof permissions)[]) {
      for (const action of permissions[resourceType]) await createPolicyRule(prisma, {
        organizationId: org.id, scope: 'team', scopeId: team.id, resourceType, action,
        effect: 'allow', createdBy: userId, bindings: [{ actorType: 'user', actorId: userId }],
      })
    }
    await seedJourneyPayroll(f, employee)
    const ledgerId = randomUUID()
    const issuer = nativeReadIssuer({ organizationId: org.id, teamId: team.id, issuerId: randomUUID(),
      configurationVersion: 1 })
    await configureFinanceNativeIssuer(prisma, actor, { contractVersion: 1, ledgerId, key: randomUUID(),
      expectedConfigurationVersion: 0, configuration: issuer.configuration,
      commercialProfile: issuer.commercialProfile })
    for (const kind of ['invoice', 'credit'] as const) {
      await createFinanceNativeSeries(prisma, actor, { contractVersion: 1, ledgerId, key: randomUUID(),
        issuer: issuer.configuration.reference, seriesId: randomUUID(), kind, prefix: kind === 'invoice' ? 'J/' : 'C/',
        firstNumber: '1', numberingPolicy: FINANCE_NATIVE_NUMBERING_POLICY })
    }
    const evidenceProject = await prisma.project.create({ data: { organizationId: org.id,
      teamId: team.id, name: 'Harbour Studio work' } })
    await prisma.projectMember.create({ data: { projectId: evidenceProject.id, userId, role: 'member' } })
    const storeTicketFile = async (title: string, filename: string, mime: string, bytes: Buffer) => {
      const ticket = await prisma.task.create({ data: { organizationId: org.id, projectId: evidenceProject.id, title,
        ownerUserId: userId, createdByUserId: userId } })
      const { attachment } = await fileService.store({ organizationId: org.id, uploaderId: userId,
        attribution: attributionFromActorContext(actor), scope: { projectId: evidenceProject.id, teamId: team.id },
        filename, mime, body: Readable.from([bytes]),
        computeDigest: true })
      const result = await linkTaskAttachments(prisma, taskActorFromContext(actor), {
        taskId: ticket.id, attachmentIds: [attachment.id],
      })
      assert.ok(!('error' in result) && result.attachments.some(file => file.id === attachment.id),
        'The fixture file must be linked through the ordinary ticket writer')
      return { ticketId: ticket.id, attachmentId: attachment.id, filename }
    }
    const original = await storeTicketFile('Harbour Studio work acceptance', 'work-acceptance.txt', 'text/plain',
      Buffer.from('Harbour Studio accepted the fixture work.\n'))
    await storeTicketFile('Harbour Studio design notes', 'design-notes.txt', 'text/plain',
      Buffer.from('Harbour Studio signed off the design notes.\n'))
    await storeTicketFile('Harbour Studio filing acknowledgement', 'filing-acknowledgement.xml', 'application/xml',
      Buffer.from('<?xml version="1.0" encoding="UTF-8"?>\r\n<Acknowledgement>Fixture reference 2401</Acknowledgement>\r\n'))
    const capability = await f.service.capabilities(actor)
    if (capability.state !== 'ready') throw new Error('Canonical CRM fixture binding is unavailable')
    const binding = capability.binding
    const draftId = randomUUID()
    const today = new Date()
    const due = new Date(today.getTime() + 30 * 24 * 60 * 60 * 1000)
    await draftService.save(actor, { contractVersion: 1, draftId, key: randomUUID(), expectedRevision: 0,
      content: FinanceDraftContentSchema.parse({ schemaVersion: 1,
        billTo: { role: 'business', reference: { organizationId: org.id, teamId: team.id, provider: 'deepcrm',
          authorityBindingId: binding.authorityBindingId, nativeObjectId: state.companyObjectId, nativeRecordId: 'record-1' },
        commercial: { legalName: draftEntered('Harbour Studio Ltd'),
          address: { lines: [draftEntered('2 Fixture Street')], locality: draftEntered('London'),
            postalCode: draftEntered('EC1A 1BB'), countryCode: draftEntered('GB') } } },
        serviceLocation: null, payer: null, issuerIntent: {},
        deliveryContact: { role: 'person', reference: { organizationId: org.id, teamId: team.id, provider: 'deepcrm',
          authorityBindingId: binding.authorityBindingId, nativeObjectId: state.personObjectId,
          nativeRecordId: contact.id },
        name: draftEntered(contact.name), email: draftEntered(contact.email) },
        currency: draftEntered('GBP'), issueDate: draftEntered(today.toISOString().slice(0, 10)),
        dueDate: draftEntered(due.toISOString().slice(0, 10)), terms: draftEntered('Pay within 30 days'),
        lines: [{ lineId: 'design-work', description: draftEntered('Harbour Studio design work'),
          quantity: draftEntered('1'), unitPrice: draftEntered('100'), discountPercent: draftEntered('0'),
          tax: draftEntered({ mode: 'exclusive', components: [{ componentId: 'vat', ratePercent: '20' }] }) }],
        evidence: [{ attachmentId: original.attachmentId, purpose: 'supporting' }],
      }) })
    await app.listen({ host: loopback, port: apiPort })
    const health = await fetch(`http://${loopback}:${apiPort}/api/health`, { signal: AbortSignal.timeout(3_000) })
    assert.equal(health.status, 200, 'Finance fixture failed its local health probe')
    return { draftId, ledgerId, localPath, original, storeTicketFile, sender: mailbox.sender, assistant,
      startUrl: adminOrigin + '/api/finance-journey/start',
      browserUrl: browserOrigin + '/api/finance-journey/start', close }
  } catch (error) {
    await close()
    throw error
  }
}

const journey = await openFinanceJourney()
const input = process.stdin.isTTY || process.argv.includes('--evidence-stdin') ? createInterface({ input: process.stdin, terminal: false }) : null
let evidenceWrites = Promise.resolve()
input?.on('line', raw => {
  evidenceWrites = evidenceWrites.then(async () => {
    try {
      assert.ok(Buffer.byteLength(raw, 'utf8') <= 16_384, 'Evidence input exceeds the fixture bound')
      const statement = FinanceNativeLegalStatementSchema.parse(JSON.parse(raw))
      const bytes = Buffer.from(JSON.stringify(statement, null, 2) + '\n')
      const title = 'Finance fixture ' + statement.kind + ' evidence'
      const original = await journey.storeTicketFile(title, statement.kind + '-statement.json', 'application/json', bytes)
      process.stdout.write('FINANCE_JOURNEY_EVIDENCE ' + JSON.stringify({
        ...original, sha256: createHash('sha256').update(bytes).digest('hex'),
      }) + '\n')
    } catch (error) {
      process.stderr.write('Finance journey evidence refused (' + (error instanceof Error ? error.name : 'error') + ')\n')
    }
  })
})
process.stdout.write('FINANCE_JOURNEY_READY ' + JSON.stringify({
  startUrl: journey.startUrl, browserUrl: journey.browserUrl, draftPath: '/finance/live/drafts/' + journey.draftId,
  ledgerId: journey.ledgerId, sender: journey.sender, recipient: journeyRecipient,
  original: journey.original, storage: journey.localPath,
  ...(journey.assistant ? { assistant: journey.assistant } : {}),
}) + '\n')
await new Promise<void>(done => {
  process.once('SIGINT', done)
  process.once('SIGTERM', done)
})
input?.close()
process.stdin.pause()
try { await evidenceWrites } finally { await journey.close() }
