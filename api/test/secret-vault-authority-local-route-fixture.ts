import assert from 'node:assert/strict'
import type { PrismaClient } from '@prisma/client'
import { createUoaHumanAdmission, prepareActorHumanAuthority } from '@nessie/runtime'
import type { AuthorizedActionContext } from '@nessie/schemas'
import Fastify from 'fastify'
import { registerSecretRoutes } from '../src/routes/secrets.js'
import type { InfisicalSecretNamespace } from '../src/services/infisical-vault.js'

export const ORGANIZATION_ID = '10000000-0000-4000-8000-000000000001'
export const USER_ID = '20000000-0000-4000-8000-000000000001'
export const TEAM_ID = '30000000-0000-4000-8000-000000000001'
const SECRET_ID = '50000000-0000-4000-8000-000000000001'

export type StoredSecret = {
  createdAt: Date; createdById: string; description: string | null; expiresAt: Date | null;
  id: string; name: string; organizationId: string; provider: string | null; reference: string;
  locked: boolean; rotatedAt: Date | null; scopeId: string; scopeType: InfisicalSecretNamespace['scopeType'];
  status: 'active' | 'revoked'; updatedAt: Date; vaultReference: string; ownerUoaSubject: string | null;
}

/** Fail on unsupported predicates instead of accidentally widening a scope fake. */
const matches = (
  row: StoredSecret, where: Record<string, unknown>,
): boolean => Object.entries(where).every(([key, filter]) => {
  if (filter === undefined) return true
  if (key === 'AND' || key === 'OR') {
    const clauses = (Array.isArray(filter) ? filter : [filter]) as Array<Record<string, unknown>>
    return key === 'AND' ? clauses.every(clause => matches(row, clause)) : clauses.some(clause => matches(row, clause))
  }
  assert.ok(Object.hasOwn(row, key), `unmodeled secret field ${key}`)
  const value = row[key as keyof StoredSecret]
  if (filter && typeof filter === 'object' && !Array.isArray(filter)) {
    const condition = filter as Record<string, unknown>
    assert.ok(Object.keys(condition).every(operator => operator === 'in' || operator === 'not'), 'unmodeled scalar filter')
    return (!('in' in condition) || (condition['in'] as unknown[]).includes(value))
      && (!('not' in condition) || value !== condition['not'])
  }
  return value === filter
})

/** Adapter tests use the actual local admission factory, never a fabricated human carrier. */
export const makeSecretRouteApp = ({ seed }: { seed?: StoredSecret } = {}) => {
  let stored: StoredSecret | null = seed ?? null
  const source: AuthorizedActionContext = { actionContext: { requestId: 'infisical-vault-route-test' },
    actor: { actorId: USER_ID, actorType: 'user', roles: ['owner'] },
    tenant: { organizationId: ORGANIZATION_ID, teamId: TEAM_ID } }
  const prisma = {
    $transaction: async <T>(callback: (tx: PrismaClient) => Promise<T>) => callback(prisma),
    $queryRaw: async (query: { strings: readonly string[]; values: readonly unknown[] }) => {
      assert.match(query.strings.join(''), /^SELECT 1 AS acquired FROM pg_advisory_xact_lock\(/u,
        'only the driver-safe name-lock SQL is modeled')
      assert.equal(query.values.length, 1)
      assert.ok(typeof query.values[0] === 'string'
        && query.values[0].startsWith(`nessie:secret-name:${ORGANIZATION_ID}:`))
      return [{ acquired: 1 }]
    },
    organization: { findUnique: async ({ where }: { where: { id: string } }) =>
      where.id === ORGANIZATION_ID ? { externalOrgId: null } : null },
    user: { findUnique: async ({ where }: { where: { id: string } }) =>
      where.id === USER_ID ? { uoaSub: null } : null },
    team: { findFirst: async ({ where }: { where: { id: string; project: { organizationId: string } } }) =>
      where.id === TEAM_ID && where.project.organizationId === ORGANIZATION_ID
        ? { externalOrgId: null, externalTeamId: null, systemManaged: false } : null },
    organizationMember: { findFirst: async ({ where }: { where: { organizationId: string; userId: string } }) =>
      where.organizationId === ORGANIZATION_ID && where.userId === USER_ID ? { id: 'local-member', role: 'owner' } : null },
    teamMember: { findFirst: async ({ where }: { where: { teamId: string; userId: string } }) =>
      where.teamId === TEAM_ID && where.userId === USER_ID ? { id: 'local-team-member' } : null },
    project: { findMany: async () => [] },
    secretGrant: { findFirst: async () => null },
    auditLog: { create: async () => ({}), findFirst: async () => null },
    secret: {
      findMany: async ({ where }: { where: Record<string, unknown> }) =>
        stored && matches(stored, where) ? [stored] : [],
      findFirst: async ({ where }: { where: Record<string, unknown> }) =>
        stored && matches(stored, where) ? stored : null,
      create: async ({ data }: { data: Omit<StoredSecret, 'createdAt' | 'id' | 'rotatedAt' | 'status' | 'updatedAt'> }) => {
        const now = new Date('2026-08-31T12:00:00.000Z')
        stored = { ...data, createdAt: now, updatedAt: now, description: data.description ?? null,
          locked: data.locked ?? false, expiresAt: data.expiresAt ?? null, id: SECRET_ID,
          provider: data.provider ?? null, rotatedAt: null, status: 'active' }
        return stored
      },
      update: async ({ data, where }: { data: Partial<Pick<StoredSecret, 'rotatedAt' | 'status'>>;
        where: { id: string } }) => {
        assert.equal(where.id, SECRET_ID)
        assert.ok(stored)
        stored = { ...stored, ...data, updatedAt: new Date('2026-08-31T12:01:00.000Z') }
        return stored
      },
    },
  } as unknown as PrismaClient
  const admission = createUoaHumanAdmission(prisma, { uoaConfigured: false })
  let actor: AuthorizedActionContext | undefined
  const app = Fastify({ logger: false })
  app.addHook('preHandler', async () => {
    actor = (await prepareActorHumanAuthority(admission, source, { fresh: true })).actorContext
    assert.ok(actor, 'the fixture must establish current local authority')
  })
  registerSecretRoutes(app, { prisma, requireActorContext: () => actor } as unknown as
    Parameters<typeof registerSecretRoutes>[1])
  return { app, stored: () => stored }
}
