import { generateKeyPairSync, randomUUID, sign } from 'node:crypto'
import type { TestContext } from 'node:test'

import Fastify from 'fastify'
import { PrismaClient } from '@prisma/client'
import { LOCAL_INFERENCE_ENABLED_SETTING_KEY, type HumanAuthorityAdmission } from '@nessie/runtime'
import { canonicalExecutorPayload, type UoaSessionIdentity } from '@nessie/schemas'

import { registerLocalInferenceRoutes } from '../src/routes/local-inference.js'
import type { RouteDeps } from '../src/routes/types.js'

/**
 * One owner's paired computer in a real database, with the signed CLI-engine
 * registration the installed app sends (executor src/local-cli-engine-host.ts).
 */
const ROUTE = '/api/local-inference/daemon/executor-cli-host'

export const seedCliWorld = async (t: TestContext) => {
  const prisma = new PrismaClient()
  const organizationId = randomUUID()
  const otherOrganizationId = randomUUID()
  const ownerId = randomUUID()
  const teammateId = randomUUID()
  await prisma.organization.createMany({ data: [
    { id: organizationId, name: `local-cli-${organizationId}` },
    { id: otherOrganizationId, name: `local-cli-other-${otherOrganizationId}` },
  ] })
  await prisma.user.createMany({ data: [
    { displayName: 'Owner', email: `${ownerId}@test.local`, id: ownerId },
    { displayName: 'Teammate', email: `${teammateId}@test.local`, id: teammateId },
  ] })
  await prisma.organizationMember.createMany({ data: [
    { organizationId, role: 'member', userId: ownerId },
    { organizationId, role: 'member', userId: teammateId },
  ] })
  const project = await prisma.project.create({ data: { name: 'CLI anchor', organizationId } })
  const team = await prisma.team.create({ data: { name: 'CLI team', projectId: project.id } })
  const keys = generateKeyPairSync('ed25519')
  const executor = await prisma.executor.create({ data: { organizationId, scopeKind: 'private',
    pairingOwnerUserId: ownerId, pairingTeamId: team.id, label: 'Mac mini', status: 'online', lastSeenAt: new Date(),
    machinePublicKey: keys.publicKey.export({ format: 'der', type: 'spki' }).toString('base64url'),
    activeConnectionEpoch: 7 } })
  await prisma.scopedSetting.create({ data: { key: LOCAL_INFERENCE_ENABLED_SETTING_KEY, locked: false,
    organizationId, scope: 'organization', updatedByUserId: ownerId, value: true } })
  const app = Fastify({ logger: false })
  const actor = { userId: ownerId }
  /** Filled in by a test whose team UOA knows (`local-cli-own-plan-db.test.ts`). */
  const uoa: { admission?: HumanAuthorityAdmission; cleanup?: () => Promise<void>
    identity?: (userId: string) => UoaSessionIdentity } = {}
  registerLocalInferenceRoutes(app, { prisma, config: { mode: 'local' },
    get humanAuthority() { return uoa.admission },
    requireActorContext: () => ({ actor: { actorType: 'user', actorId: actor.userId, roles: ['member'] },
      tenant: { organizationId, teamId: team.id },
      actionContext: { requestId: `req-${randomUUID()}`, teamId: team.id,
        ...(uoa.identity ? { uoaIdentity: uoa.identity(actor.userId) } : {}) } }),
    requireUserActor: () => true,
  } as unknown as RouteDeps)
  t.after(async () => {
    await uoa.cleanup?.()
    await app.close()
    await prisma.agent.updateMany({ where: { organizationId }, data: { localInferenceBindingId: null } })
    await prisma.agentLocalInferenceBinding.deleteMany({ where: { organizationId } })
    await prisma.localInferenceHost.deleteMany({
      where: { organizationId: { in: [organizationId, otherOrganizationId] } } })
    await prisma.localInferencePolicyVersion.deleteMany({ where: { organizationId } })
    await prisma.executorTeamAccess.deleteMany({ where: { executorId: executor.id } })
    await prisma.teamMember.deleteMany({ where: { teamId: team.id } })
    await prisma.executor.deleteMany({ where: { organizationId } })
    await prisma.scopedSetting.deleteMany({ where: { organizationId } })
    await prisma.agent.deleteMany({ where: { organizationId } })
    await prisma.organization.deleteMany({ where: { id: { in: [organizationId, otherOrganizationId] } } })
    await prisma.user.deleteMany({ where: { id: { in: [ownerId, teammateId] } } })
    await prisma.$disconnect()
  })
  /** What the installed computer sends (executor src/local-cli-engine-host.ts). */
  const register = (input: { engine?: 'codex' | 'claude-code'; profileId?: string | null
    available?: boolean; reason?: string; epoch?: string; observedAt?: string; tamper?: boolean }) => {
    const payload = { available: input.available ?? true, connectionEpoch: input.epoch ?? '7',
      engine: input.engine ?? 'codex', executorId: executor.id,
      observedAt: input.observedAt ?? new Date().toISOString(), profileId: input.profileId ?? null,
      ...(input.reason ? { reason: input.reason } : {}) }
    const signature = sign(null, Buffer.from(canonicalExecutorPayload(
      'nessie.executor.daemon.local_inference.cli_host.v1',
      input.tamper ? { ...payload, engine: 'claude-code' } : payload)),
    keys.privateKey).toString('base64url')
    return app.inject({ method: 'POST', url: ROUTE, payload: { ...payload, signature } })
  }
  return { actor, app, executor, organizationId, otherOrganizationId, ownerId, prisma, project, register, team,
    teammateId, uoa }
}

export const DIGEST = 'd'.repeat(64)
/** The one model a Codex host heartbeats (executor docs/local-cli-engines.md §2). */
export const codexModel = (state: 'ready' | 'signed_out' = 'ready') => ({
  name: 'cli:codex', displayName: 'Codex', cliEngine: 'codex', cliEngineState: state,
  identitySource: 'owner_configuration', manifestDigest: DIGEST, capabilities: ['text', 'tools'],
  numCtxCap: null, remoteHost: null, remoteModel: null, sizeBytes: null, reportedAt: new Date().toISOString(),
})
