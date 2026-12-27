import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import type { TestContext } from 'node:test'
import Fastify, { type FastifyInstance } from 'fastify'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { FINANCE_CASH_RECOVERY_RESOURCE } from '@nessie/schemas/finance-cash-recovery'
import { FINANCE_NATIVE_ISSUER_RULESETS } from '@nessie/schemas/finance-native-rules'
import { registerFinanceCashRoutes } from '../src/routes/finance-cash.js'
import type { RouteDeps } from '../src/routes/types.js'
import type { FinanceNativeRequirement } from '../src/services/finance-native-access.js'
import { createFinanceEntity, updateFinanceEntity } from '../src/services/finance-entities/service.js'
import { createPolicyRule } from '../src/services/policy-rules.js'
import { ring } from './at-rest-secret-fixture.js'
import { admitLocalFinanceHuman } from './finance-authority.fixture.js'
import { cashBook } from './finance-cash-book.fixture.js'

const base = '/api/v1/finance'
const origin = 'https://finance.test'

/** One team with two businesses, reached only through the routes the pages call. */
export async function twoBusinesses(t: TestContext,
  register: (app: FastifyInstance, deps: RouteDeps) => void = registerFinanceCashRoutes) {
  const fixture = await cashBook(t)
  const { db, scope, user, receiptFiles } = fixture
  const grant = (requirement: FinanceNativeRequirement
    | { resourceType: typeof FINANCE_CASH_RECOVERY_RESOURCE; action: 'view' }) =>
    createPolicyRule(db, { organizationId: scope.organizationId, scope: 'team', scopeId: scope.teamId,
      ...requirement, effect: 'allow', createdBy: user.id, bindings: [{ actorType: 'user', actorId: user.id }] })
  // Finding a saved operation by its key is a permission of its own, given to a person by name.
  await grant({ resourceType: FINANCE_CASH_RECOVERY_RESOURCE, action: 'view' })
  // The receipt queue is for a person in a browser session, so the actor has one.
  const actor = await admitLocalFinanceHuman(db, AuthorizedActionContextSchema.parse({
    actor: { actorType: 'user', actorId: user.id }, tenant: scope,
    actionContext: { requestId: randomUUID(), sessionId: randomUUID() } }))
  const usual = await createFinanceEntity(db, scope, { name: 'London Ltd', countryCode: 'GB', currency: 'GBP',
    entityKind: 'company', isDefault: true })
  const second = await createFinanceEntity(db, scope, { name: 'Brno s.r.o.', countryCode: 'CZ', currency: 'CZK',
    entityKind: 'company', isDefault: false })
  const makeDefault = (business: { id: string }) => updateFinanceEntity(db, scope, business.id, { isDefault: true })
  const archive = (business: { id: string }) => updateFinanceEntity(db, scope, business.id, { archived: true })
  /** The person's connected program, which can ask for Finance changes and never make them. */
  const program = async () => {
    const [team, { tokenVersion }] = await Promise.all([
      db.team.findUniqueOrThrow({ where: { id: scope.teamId }, select: { projectId: true } }),
      db.user.findUniqueOrThrow({ where: { id: user.id }, select: { tokenVersion: true } }),
    ])
    const credential = await db.agentAccessCredential.create({ data: { ...scope, projectId: team.projectId,
      userId: user.id, tokenVersion, scopes: ['finance_read', 'finance_write'], label: 'Bookkeeping program',
      tokenHash: randomUUID(), tokenPrefix: 'nag1_test', expiresAt: new Date(Date.now() + 3_600_000) } })
    return admitLocalFinanceHuman(db, AuthorizedActionContextSchema.parse({
      actor: { actorType: 'user', actorId: user.id }, tenant: scope,
      actionContext: { requestId: randomUUID(), effectiveUserId: user.id, agentCredentialId: credential.id } }))
  }
  const app = Fastify()
  t.after(() => app.close())
  app.addHook('onRequest', async request => { request.authenticatedWith = 'session' })
  register(app, { prisma: db, fileService: receiptFiles.files, requireActorContext: () => actor,
    requireUserActor: () => true, config: { mode: 'local' }, allowedCorsOrigins: new Set([origin]),
    encryptionKeyRing: ring, parseHeaderValue: (value: string) => value,
    isJsonContentType: () => true } as unknown as RouteDeps)
  const address = (path: string, business?: string) =>
    base + path + (business ? (path.includes('?') ? '&' : '?') + 'entityId=' + business : '')
  const read = async (path: string, business?: string) => app.inject({ url: address(path, business) })
  const change = async (path: string, payload: object, business?: string, method: 'POST' | 'PUT' = 'POST') =>
    app.inject({ method, url: address(path, business),
      headers: { origin, 'content-type': 'application/json' }, payload })
  const send = (path: string, command: object, business?: string, key: string = randomUUID()) =>
    change(path, { key, command }, business)
  const saved = async (path: string, command: object, business?: string, key?: string) => {
    const response = await send(path, command, business, key)
    assert.equal(response.statusCode, 200, response.body)
    return response.json().data.resultId as string
  }
  return { ...fixture, actor, usual, second, grant, makeDefault, archive, program, read, change, send, saved }
}

/** The first invoicing setup of the team's British business. */
export function issuerSetup({ organizationId, teamId }: { organizationId: string; teamId: string }) {
  const rule = FINANCE_NATIVE_ISSUER_RULESETS.find(value => value.issuingCountryCode === 'GB')!
  return { contractVersion: 1 as const, key: randomUUID(), ledgerId: randomUUID(), expectedConfigurationVersion: 0,
    configuration: { schemaVersion: 1 as const,
      reference: { organizationId, teamId, issuerId: randomUUID(), configurationVersion: 1 },
      business: { legalName: 'London Ltd', postalAddress: { lines: ['1 Fixture Street'], locality: 'Fixture Town',
        postalCode: '12345', countryCode: 'GB' }, registrations: [],
      taxRegistrations: [{ scheme: 'GB_VAT', value: 'GB123456789' }] },
      issuingCountryCode: 'GB' as const, defaultCurrencyCode: 'GBP' as const, ruleset: rule.reference,
      retentionPolicy: rule.retentionPolicy },
    commercialProfile: null }
}
