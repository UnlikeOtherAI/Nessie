import { generateKeyPairSync, randomUUID, sign, type KeyObject } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import {
  createNativeKnowledgeProvider,
  type NativeKnowledgeProviderOptions,
} from '@nessie/knowledge'
import { createFileService, createUoaHumanAdmission, getStorage } from '@nessie/runtime'
import {
  AuthorizedActionContextSchema,
  canonicalExecutorPayload,
  type AuthorizedActionContext,
  type FolderSyncOperation,
} from '@nessie/schemas'

import { createKnowledgePageWithReceiptInTransaction } from '../../../api/src/services/knowledge-page-creations.js'
import type { FolderSyncUploadDeps } from '../src/folder-sync-uploads.js'
import { folderSyncDescendantHash } from '../src/folder-sync-write-support.js'

/**
 * One private, online computer paired by its owner in one team of an
 * unbound organisation, the owner's documents around it, and the helpers a
 * daemon uses: signed bodies, signed header envelopes, the owner's
 * confirmation. Every id is fresh and the teardown deletes by organisation,
 * so suites sharing the database never meet.
 *
 * Spaces: a project space (the owner is a project member), an organisation
 * space, the owner's My Docs, a restricted space, a sensitive space, an agent
 * home — and an organisation space in another team, which no listing may name.
 */

export const dbTest = process.env.DATABASE_URL ? test : test.skip

export const syncPrisma = (connectionLimit = 8): PrismaClient => {
  const url = new URL(process.env.DATABASE_URL as string)
  url.searchParams.set('connection_limit', String(connectionLimit))
  return new PrismaClient({
    datasources: { db: { url: url.toString() } },
    transactionOptions: { maxWait: 20_000, timeout: 30_000 },
  })
}

const machineKeys = () => {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519')
  const machinePublicKey = publicKey.export({ format: 'der', type: 'spki' }).subarray(-32).toString('base64url')
  return { privateKey, machinePublicKey }
}

const signWith = (privateKey: KeyObject, payload: Record<string, unknown>, domain = 'sync'): string =>
  sign(null, Buffer.from(canonicalExecutorPayload(`nessie.executor.daemon.${domain}.v1`, payload)), privateKey)
    .toString('base64url')

export type SyncWorld = Awaited<ReturnType<typeof seedSyncWorld>>

export const seedSyncWorld = async (prisma: PrismaClient, options: { scopeKind?: 'private' | 'organization' } = {}) => {
  const organizationId = randomUUID()
  const [ownerId, colleagueId] = [randomUUID(), randomUUID()]
  const executorId = randomUUID()
  const { privateKey, machinePublicKey } = machineKeys()
  await prisma.organization.create({ data: { id: organizationId, name: `folder-sync ${organizationId}` } })
  await prisma.user.createMany({
    data: [ownerId, colleagueId].map((id) => ({ id, email: `${id}@folder-sync.test`, displayName: id.slice(0, 8) })),
  })
  await prisma.organizationMember.createMany({
    data: [{ organizationId, userId: ownerId, role: 'member' }, { organizationId, userId: colleagueId, role: 'owner' }],
  })
  const project = await prisma.project.create({
    data: { name: 'Docs', organizationId, members: { create: [{ userId: ownerId, role: 'member' }] } },
  })
  const team = await prisma.team.create({ data: { name: 'UnlikeOtherAI', projectId: project.id } })
  await prisma.teamMember.createMany({ data: [ownerId, colleagueId].map((userId) => ({ teamId: team.id, userId })) })
  const otherProject = await prisma.project.create({ data: { name: 'Elsewhere', organizationId } })
  await prisma.team.create({ data: { name: 'Elsewhere', projectId: otherProject.id } })
  const agent = await prisma.agent.create({ data: { name: 'Helper', organizationId, ownerUserId: ownerId, teamId: team.id } })
  const space = (name: string, data: Record<string, unknown> = {}) => prisma.knowledgeSpace.create({
    data: { organizationId, projectId: project.id, name, createdBy: ownerId, visibility: 'project', ...data },
  })
  const spaces = {
    project: await space('Specs'),
    organization: await space('Handbook', { visibility: 'organization', createdBy: colleagueId }),
    personal: await space('My Docs', { visibility: 'private', userId: ownerId, metadata: { personal: true } }),
    restricted: await space('Board', { sensitivityTier: 'restricted' }),
    sensitive: await space('Payroll', { sensitivityTier: 'sensitive' }),
    agentHome: await space('Helper home', { ownerAgentId: agent.id, visibility: 'private' }),
    otherTeam: await prisma.knowledgeSpace.create({ data: {
      organizationId, projectId: otherProject.id, name: 'Other team', createdBy: colleagueId, visibility: 'organization',
    } }),
  }
  await prisma.executor.create({
    data: {
      id: executorId, organizationId, pairingOwnerUserId: ownerId, pairingTeamId: team.id, label: 'Ondrej PC',
      scopeKind: options.scopeKind ?? 'private', status: 'online', lastSeenAt: new Date(),
      activeConnectionEpoch: 1n, machinePublicKey,
    },
  })
  const storageDir = await mkdtemp(path.join(tmpdir(), 'nessie-folder-sync-'))
  const storage = getStorage({ provider: 'filesystem', localPath: storageDir })
  const fileService = createFileService({ prisma, storage, maxUploadBytes: 64 * 1024 * 1024 })
  const knowledgeOptions: NativeKnowledgeProviderOptions = {
    readMarkdownAttachment: async (attachmentId, orgId) =>
      (await fileService.openStream(attachmentId, orgId))?.stream ?? null,
  }
  const provider = createNativeKnowledgeProvider(prisma, knowledgeOptions)
  const deps: FolderSyncUploadDeps = {
    humanAuthority: createUoaHumanAdmission(prisma),
    fileService,
    provider,
    knowledgeOptions,
    withActorContext: (_actor, operation) => operation(),
    createPageWithReceipt: (tx, actor, key, body, input, onCreated, preparedMarkdown) =>
      createKnowledgePageWithReceiptInTransaction(tx, provider, actor, key, body, input, onCreated, preparedMarkdown),
    maxUploadBytes: 64 * 1024 * 1024,
    renderSpreadsheet: async () => { throw new Error('no spreadsheet in this fixture') },
  }

  const owner: AuthorizedActionContext = AuthorizedActionContextSchema.parse({
    actor: { actorType: 'user', actorId: ownerId, roles: ['member'] },
    tenant: { organizationId, teamId: team.id, projectId: project.id },
    actionContext: { requestId: `folder-sync-${randomUUID()}` },
  })
  const colleague: AuthorizedActionContext = AuthorizedActionContextSchema.parse({
    actor: { actorType: 'user', actorId: colleagueId, roles: ['owner'] },
    tenant: { organizationId, teamId: team.id, projectId: project.id },
    actionContext: { requestId: `folder-sync-${randomUUID()}` },
  })

  /** A signed JSON body for `operation`, observed now. */
  const signed = <T extends Record<string, unknown>>(operation: FolderSyncOperation, fields: T, at = new Date()) => {
    const payload = {
      connectionEpoch: '1', executorId, observedAt: at.toISOString(), operation,
      ...(operation === 'archive' ? { descendantHash: folderSyncDescendantHash([]) } : {}), ...fields,
    }
    return { ...payload, signature: signWith(privateKey, payload) }
  }
  /** A byte route's header envelope and its signature. */
  const envelope = (operation: 'download' | 'upload_part', fields: Record<string, unknown>, at = new Date()) => {
    const payload = { connectionEpoch: '1', executorId, observedAt: at.toISOString(), operation, ...fields }
    return { header: JSON.stringify(payload), signature: signWith(privateKey, payload) }
  }
  /** Sign with a key that is not the machine's. */
  const forged = <T extends Record<string, unknown>>(operation: FolderSyncOperation, fields: T) => {
    const payload = { connectionEpoch: '1', executorId, observedAt: new Date().toISOString(), operation, ...fields }
    return { ...payload, signature: signWith(machineKeys().privateKey, payload) }
  }

  /** The heartbeat's own signature domain. */
  const signHeartbeat = (payload: Record<string, unknown>) => signWith(privateKey, payload, 'heartbeat')

  const page = (spaceId: string, data: Record<string, unknown>) => provider.createPage({
    organizationId, projectId: project.id, spaceId, authorType: 'user', authorId: ownerId, createdBy: ownerId,
    title: 'Untitled', ...data,
  } as Parameters<typeof provider.createPage>[0])

  const teardown = async () => {
    await prisma.executorFolderSyncPartAttempt.deleteMany({ where: { organizationId } })
    await prisma.knowledgeChangeJournal.deleteMany({ where: { organizationId } })
    await prisma.organization.delete({ where: { id: organizationId } }).catch(() => undefined)
    await prisma.user.deleteMany({ where: { id: { in: [ownerId, colleagueId] } } })
    await rm(storageDir, { force: true, recursive: true })
  }

  return {
    organizationId, ownerId, colleagueId, executorId, project, team, spaces, agent, deps, fileService, provider,
    owner, colleague, signed, envelope, forged, signHeartbeat, page, teardown, storageDir, storage,
    machinePrivateKey: privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64url'),
  }
}

/**
 * The machine asks (handshake) and the owner allows: the sync is live. A
 * daemon still sends its retired `includeSensitive` choice, which nothing reads.
 */
export const goLive = async (prisma: PrismaClient, world: SyncWorld, daemonChoice = true) => {
  const { handshakeFolderSync } = await import('../src/folder-sync-record.js')
  const { confirmFolderSync } = await import('../src/folder-sync-person.js')
  const handshake = await handshakeFolderSync(prisma,
    { adminOrigin: 'https://acme.nessie.test', maxUploadBytes: 64 * 1024 * 1024 },
    world.signed('handshake', { requested: { rootLabel: 'Nessie', includeSensitive: daemonChoice } }) as never)
  await confirmFolderSync(prisma, world.owner, world.executorId)
  return handshake
}
