import type { DevThreadLink, Prisma, PrismaClient } from '@prisma/client'
import type { EncryptionKeyRingInput } from '@nessie/runtime'
import { allowsExternalTicketLaunch, devThreadAdmission, physicalT3OrganizePolicy,
  verifiedDevEnvironmentMachine } from '@nessie/executor-manage'
import { DEV_T3_CATALOG_ID, t3TurnBusy, type DevT3Client, type devT3Connection, type SecretResolver } from '@nessie/mcp-manage'
import { canAdoptThreadModel } from './dev-ticket-config.js'
import { coordinationSession } from './dev-ticket-coordination.js'
import { identity, idlePage, importProof, pendingRun, pullLinks, type Page } from './dev-ticket-import-proof.js'
import { currentWorkspace, currentWriter, endedWriter, launchGrant, type TicketWriter } from './dev-ticket-writer.js'
import { digest, matchingProjects, type TicketWorkspace, type WorkspaceReader } from './dev-ticket-workspace.js'

export const sameRepository = (a: TicketWorkspace['repository'], b: TicketWorkspace['repository']) =>
  a.provider === b.provider && a.host === b.host && a.repositoryId === b.repositoryId
  && a.repository.toLowerCase() === b.repository.toLowerCase() && a.base === b.base

export type Discovery = {
  db: PrismaClient; writer: TicketWriter; link: DevThreadLink; route: TicketWorkspace; readRoutes: WorkspaceReader
  resolver: SecretResolver; connect: typeof devT3Connection; encryption: EncryptionKeyRingInput
  triggerId: string | null; ownerUserId: string | null; allowGrantRotation?: boolean
}
type Env = { id: string; instanceId: string; machineId: string; remoteEnvironmentId: string }
export type Candidate = {
  env: Env; page: Page; route: TicketWorkspace; token: string; grant: string; source: Page['thread']
  sourceClient: DevT3Client
  proof: NonNullable<Awaited<ReturnType<typeof importProof>>>
} & Awaited<ReturnType<typeof devT3Connection>>

export async function ticketPeerRegistration(tx: Prisma.TransactionClient, deps: Discovery, env: Env,
  kind: 'native-import' | 'ticket-transfer') {
  const { writer } = deps
  const { organizationId, teamId } = writer
  const row = await tx.devEnvironment.findFirst({ where: { ...env, organizationId, teamId } })
  if (!row || !env.remoteEnvironmentId) return
  const owner = async (id: string) => {
    const app = await tx.mcpServerInstance.findFirst({ where: { id, organizationId, scopeType: 'user',
      catalogEntryId: DEV_T3_CATALOG_ID }, select: { installedBy: true, scopeId: true } })
    return app && app.installedBy === app.scopeId ? app.scopeId : null
  }
  const sourceOwner = await owner(writer.intent.instanceId)
  const peerOwner = await owner(env.instanceId)
  // A native import copies history. A ticket transfer is a separate launch
  // on a team Computer with its own independent owner grant.
  if (!sourceOwner || !peerOwner || kind === 'native-import' && peerOwner !== sourceOwner
    || !await verifiedDevEnvironmentMachine(tx, { organizationId, teamId }, env.instanceId, env.machineId)
    || !await allowsExternalTicketLaunch(tx, writer.projectId, env.id, env.machineId, deps.route.repository)) return
  return row
}

async function importScanAuthority(tx: Prisma.TransactionClient, deps: Discovery, env: Env) {
  if (env.id === deps.link.environmentId) return
  const { writer } = deps
  const row = await ticketPeerRegistration(tx, deps, env, 'native-import')
  if (!row) return
  const reason = await devThreadAdmission(tx, deps.encryption, row, writer.taskId, deps.ownerUserId)
  const admissible = !reason || reason === 'slots_full'
  if (!admissible) {
    if (reason !== 'pinned_elsewhere' && reason !== 'platform_mismatch') return
    // Placement checks return before owner_paused, sessions_off, not_lent and outside_hours;
    // re-evaluate without placement so those non-placement refusals still fail closed.
    const scanReason = await devThreadAdmission(tx, deps.encryption, row, writer.taskId, deps.ownerUserId,
      undefined, { ignorePlacement: true })
    if (scanReason && scanReason !== 'slots_full') return
  }
  const grant = await launchGrant(tx, writer, env.instanceId)
  return { grant, admissible }
}

async function importAuthority(tx: Prisma.TransactionClient, deps: Discovery, env: Env) {
  const access = await importScanAuthority(tx, deps, env)
  return access?.admissible ? access.grant : undefined
}

export async function discoverImports(deps: Discovery, pendingMove?: { environmentId: string; threadId: string }) {
  const { db, writer, link, route, readRoutes, resolver, connect, triggerId } = deps
  const candidates: Candidate[] = []
  const watch = { ...writer.intent.importWatch }
  const outstanding = new Set(Object.keys(watch))
  const denied = { candidates, incomplete: true, movedTo: null, watch }
  if (writer.intent.environmentId !== link.environmentId || writer.intent.t3ProjectId !== link.remoteProjectId
    || writer.teamId !== link.teamId || writer.taskId !== link.taskId || writer.projectId !== link.projectId
    || writer.organizationId !== link.organizationId || writer.workUnitId || (writer.pendingTurn && !pendingMove)
    || !link.threadId || writer.sessionId !== link.threadId
    || route.isolation !== 'stock' || (await coordinationSession(db, writer))?.kind === 'session') return denied
  const allowGrantRotation = Boolean(deps.allowGrantRotation && writer.withdrawnAt && writer.releasedAt)
  if (writer.withdrawnAt) {
    await endedWriter(db, writer, link, { allowGrantRotation })
    await currentWorkspace(db, writer, link, readRoutes, { allowGrantRotation })
  } else await currentWriter(db, writer, link, readRoutes)
  const { organizationId, teamId } = writer
  const old = await connect(db, resolver, organizationId, writer.intent.instanceId, triggerId)
  if (old.credentialDigest !== link.credentialDigest) return denied
  const original = await old.client.read(link.threadId, { limit: 1 }, 50)
  const { thread: source } = original
  const movedTo = source.movedTo ?? null
  if (pendingMove && (!writer.pendingTurn || writer.withdrawnAt || writer.releasedAt
    || !movedTo || source.snoozed || t3TurnBusy(source) || pendingRun(original)
    || movedTo.environmentId !== pendingMove.environmentId || movedTo.threadId !== pendingMove.threadId)) {
    return denied
  }
  const watchOnly = (!movedTo && !source.archived) || t3TurnBusy(source) || pendingRun(original)
  if (watchOnly && !outstanding.size) return { ...denied, movedTo }
  const routes = await readRoutes(writer)
  const environments = await db.devEnvironment.findMany({ where: {
    organizationId, teamId, id: { not: link.environmentId }, instanceId: { not: null }, machineId: { not: null },
    ...(source.movedTo ? { remoteEnvironmentId: source.movedTo.environmentId } : {}),
  }, orderBy: { id: 'asc' }, take: 51 })
  if (environments.length > 50) return { ...denied, movedTo }
  let incomplete = watchOnly
  for (const row of environments) {
    const { id, instanceId, machineId, remoteEnvironmentId } = row
    const base = routes.find(r => r.environmentId === id && r.machineId === machineId && r.isolation === 'stock'
      && sameRepository(r.repository, route.repository))
    if (!base) continue
    if (!instanceId || !machineId || !remoteEnvironmentId) { incomplete = true; continue }
    const env = { id, instanceId, machineId, remoteEnvironmentId }
    try {
      const access = await importScanAuthority(db, deps, env)
      if (!access) { incomplete = true; continue }
      const remote = await connect(db, resolver, organizationId, instanceId, triggerId)
      const listed = await remote.client.projects()
      if (listed.length >= 200) incomplete = true
      const projects = await matchingProjects(base, remote.client, listed.map(p => p.id))
      for (const project of projects) {
        // A complete scan of this same project is the only negative evidence. An outage,
        // a missing grant, or a truncated list must never erase a previously observed writer.
        // The T3 environment and project survive removing and re-adding a Nessie Computer.
        // Ownership, machine, grants and repository were checked on the current registration above.
        const scope = digest([remoteEnvironmentId, project.t3ProjectId])
        if (watchOnly && !outstanding.has(scope)) continue
        const pages = await remote.client.branchThreads(project.t3ProjectId, writer.branch, true, ids => {
          outstanding.delete(scope)
          if (ids.length) watch[scope] = digest(ids.sort())
          else delete watch[scope]
        })
        if (watchOnly) continue
        const attempt = writer.intent.importAttempt
        // The branch list deliberately excludes settled threads. Read only the exact
        // destination in T3's move receipt or the existing settlement attempt. Never
        // turn a historical ticket reference or a branch match into read authority.
        const exact = attempt?.environmentId === id ? attempt.threadId
          : !attempt && !pages.length ? movedTo?.threadId : undefined
        if (exact && !pages.some(p => p.thread.threadId === exact)) {
          const saved = await remote.client.read(exact, { limit: 1 }, 50)
          if (saved.thread.threadId === exact && saved.thread.settled
            && saved.thread.projectId === project.t3ProjectId) pages.push(saved)
        }
        for (const page of pages) {
          const t = page.thread
          if (t.readOnly || (movedTo && t.threadId !== movedTo.threadId)) continue
          if (!access.admissible || !canAdoptThreadModel(writer, project, t)) {
            incomplete = true
            continue
          }
          const proof = await importProof(db, writer, old.client, source, remote.client, t, remoteEnvironmentId)
          if (!proof || await db.devThreadLink.count({ where: { environmentId: id, threadId: t.threadId } })) {
            incomplete = true
            continue
          }
          const token = digest([writer.id, writer.generation, identity(source), id, remoteEnvironmentId, instanceId,
            machineId, remote.credentialDigest, access.grant, digest(project), identity(t)])
          candidates.push({ ...remote, env, route: project, source, sourceClient: old.client, page, proof,
            grant: access.grant, token })
        }
      }
    } catch { incomplete = true }
  }
  return { candidates, movedTo, watch,
    incomplete: incomplete || outstanding.size > 0 || (!!movedTo && !candidates.length) }
}

// Only the active writer poll or reconciliation maintains these opaque reservation hints.
// They confer no read, relink, or settlement authority. A rebind discards the old hints.
export async function observeActiveImports(deps: Discovery) {
  const { writer, db } = deps
  const scan = await discoverImports(deps)
  const prior = writer.intent.importWatch
  const held = Object.keys(scan.watch).length > 0
  if (digest(prior ?? {}) !== digest(scan.watch)) {
    const changed = await db.$executeRaw`UPDATE dev_ticket_writers SET intent = (intent - 'importWatch')
      || ${JSON.stringify(held ? { importWatch: scan.watch } : {})}::jsonb
      WHERE id = ${writer.id}::uuid AND session_id = ${writer.sessionId} AND machine_id = ${writer.machineId}::uuid
        AND released_at IS NULL AND withdrawn_at IS NULL AND pending_turn IS NULL
        AND last_run_id IS NOT DISTINCT FROM ${writer.lastRunId}
        AND intent->'importWatch' IS NOT DISTINCT FROM ${prior ? JSON.stringify(prior) : null}::jsonb`
    if (!changed) throw new Error('Ticket import observation changed. Inspect the session again.')
    writer.intent.importWatch = held ? scan.watch : undefined
  }
  return { ...scan, held }
}

// Historical association only. A new turn changes the action reference, but does
// not turn the same physical import into a new writer or confer any authority.
export function importBinding(writer: TicketWriter, candidate: Candidate) {
  const { thread } = candidate.page
  return digest(['ticket-import-v1', writer.workId, writer.id, writer.sessionId,
    candidate.env.remoteEnvironmentId, thread.projectId, thread.threadId])
}

export type Scan = Awaited<ReturnType<typeof discoverImports>>
export function selectImport(scan: Scan, token?: string) {
  const matches = token ? scan.candidates.filter(c => c.token === token) : scan.candidates
  return matches.length === 1 && (token || !scan.incomplete) ? matches[0] : undefined
}

// Call again under the physical thread lock before mutation, including after a prior lost reply.
export async function confirmImport(tx: Prisma.TransactionClient, deps: Discovery, c: Candidate,
  mutate: boolean | 'settledMove') {
  const { writer, link, readRoutes } = deps
  const { env, page, route } = c
  const t = page.thread
  const policy = await physicalT3OrganizePolicy(tx, { threadId: t.threadId, registrationId: env.id,
    executorId: env.machineId }, { lock: !!mutate })
  const routes = await readRoutes(writer)
  const current = routes.find(r => r.environmentId === env.id && r.machineId === env.machineId)
  if (policy.links.length || !current || digest({ ...current, t3ProjectId: route.t3ProjectId }) !== digest(route)
    || await importAuthority(tx, deps, env) !== c.grant) throw new Error('Destination access changed.')
  if (writer.withdrawnAt) {
    await endedWriter(tx, writer, link)
    await currentWorkspace(tx, writer, link, readRoutes)
  } else await currentWriter(tx, writer, link, readRoutes)
  const remote = (instance: string) => deps.connect(deps.db, deps.resolver,
    writer.organizationId, instance, deps.triggerId)
  const old = await remote(writer.intent.instanceId)
  const fresh = await remote(env.instanceId)
  if (old.credentialDigest !== link.credentialDigest || fresh.credentialDigest !== c.credentialDigest
    || !(await matchingProjects(deps.route, old.client, [writer.intent.t3ProjectId])).length
    || !(await matchingProjects(route, fresh.client, [route.t3ProjectId])).length) {
    throw new Error('T3 sign-in or project changed.')
  }
  const settledMove = mutate === 'settledMove'
  if (settledMove && (!c.source.movedTo || !t.settledAt || !t.settled
    || (await fresh.client.branchThreads(route.t3ProjectId, writer.branch, true)).length)) {
    throw new Error('Verify the settled move and the absence of another writer.')
  }
  const original = await old.client.read(c.source.threadId, { limit: 1 }, 50)
  const latest = await fresh.client.read(t.threadId, { limit: 1 }, 50)
  const { thread: source } = original
  const { thread } = latest
  if (source.snoozed !== c.source.snoozed || (writer.pendingTurn && source.snoozed)
    || source.settled !== c.source.settled
    || identity(source) !== identity(c.source)
    || t3TurnBusy(source) || pendingRun(original) || source.archived !== c.source.archived
    || thread.parentThreadId || identity(thread) !== identity(t) || thread.archived || thread.readOnly || thread.movedTo
    || (mutate && (pullLinks(thread) !== pullLinks(t) || !idlePage(page) || !idlePage(latest)
      || source.snoozed || thread.settled !== settledMove || t.settled !== settledMove
      || (settledMove && thread.settledAt !== t.settledAt)))) {
    throw new Error('The T3 import changed or is busy. Inspect it again. Do not launch another writer.')
  }
  return latest
}
