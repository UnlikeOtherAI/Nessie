/**
 * X4 clean-session rediscovery: seed the synthetic recovery case (README.md in this folder).
 *
 * Copy this folder and ../baseline to <checkout>/api/scripts/ontology/{x4,baseline}/ and run from <checkout>/api:
 *
 *   node --env-file-if-exists=../.env --import tsx scripts/ontology/x4/seed-x4-fixture.ts [--check-only]
 *     [--effort low|medium|high]   (default low: local Strata accepts only low)
 *
 * It refuses unless DATABASE_URL is loopback and names exactly X4_DATABASE_NAME, the checkout's product source is
 * the pinned revision's, and the database holds no organisation or user. Every row is written by the product's
 * own writer at the pinned revision (README "What writes what"). Writes fixture.json (ids, printed), key.json
 * (the sealed answer key and the cleanup census, mode 0600, never printed; its SHA-256 is printed),
 * credentials.json (mode 0600, never printed) and seed-privileges.json to X4_OUT_DIR. Starts no model work.
 */
import { randomBytes, randomUUID } from 'node:crypto'
import { chmodSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { PrismaClient } from '@prisma/client'
import { createNativeKnowledgeProvider, loadSpaceViewer } from '@nessie/knowledge'
import { AuthorizedActionContextSchema, ScheduledTriggerLaunchOriginSchema } from '@nessie/schemas'
import {
  addTaskDocumentLink, bindAgentToChannel, createAgentRecord, createAgentTrigger, createChannelForUser,
  createProjectInTransaction, createProjectTask, createTaskComment, createTeamEnvironmentInTransaction,
  ensureDefaultThread, transitionProjectTask,
} from '@nessie/team-admin'

import { hashPassword } from '../../../src/auth/password.js'
import { seedBootstrapRecords } from '../../../src/db/seed.js'
import { ensureSystemAgentsForMember } from '../../../src/services/system-agents-bootstrap.js'
import { createUserForOrganization } from '../../../src/services/users.js'
import { buildFacts, controlLeakTokens, NAMES, PAGES, PEOPLE, STALE_LABEL, TICKETS, type Seeded } from './x4-case.js'
import { closure, countRows, loadSchema, privilegeSnapshot, scanRows, snapshotKeys } from './x4-census.mjs'
import {
  coldStartPrompt, databaseGuard, exactIdsPrompt, outDir, PROTOCOL, revisionGuard, sha256File,
} from './x4-shared.mjs'

const SCRIPT = 'seed-x4-fixture'
const fail = (message: string): never => {
  console.error(`${SCRIPT}: ${message}`)
  process.exit(2)
}
const writePrivate = (path: string, value: unknown) => {
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 })
  chmodSync(path, 0o600)
}
const ok = <T extends object>(value: T, what: string): Exclude<T, { error: unknown }> => {
  if ('error' in value) fail(`${what} refused: ${JSON.stringify(value)}`)
  return value as Exclude<T, { error: unknown }>
}
/** Far enough ahead that the schedule never fires before run-x4.mjs re-times it inside the lock. */
const PARKED_FIRE_AT = () => new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString()

const EFFORTS = ['low', 'medium', 'high'] as const
type Effort = (typeof EFFORTS)[number]
const effortOption = (): Effort => {
  const index = process.argv.indexOf('--effort')
  if (index === -1) return 'low'
  const value = process.argv[index + 1]
  if (!value || !(EFFORTS as readonly string[]).includes(value)) {
    fail(`--effort must be one of ${EFFORTS.join(' | ')}`)
  }
  return value as Effort
}

const main = async () => {
  const checkOnly = process.argv.includes('--check-only')
  const effort = effortOption()
  const database = databaseGuard(SCRIPT)
  const revision = revisionGuard(SCRIPT, import.meta.url)
  const out = outDir(SCRIPT)
  if (checkOnly) {
    console.log(JSON.stringify({ checkOnly: true, protocol: PROTOCOL, database, revision, out, effort }, null, 2))
    return
  }
  const prisma = new PrismaClient()
  try {
    const [organizations, users] = await Promise.all([prisma.organization.count(), prisma.user.count()])
    if (organizations > 0 || users > 0) fail('the database already has organisations or users; use a fresh database')
    const schema = await loadSchema(prisma)
    const preSeedKeys = await snapshotKeys(prisma, schema)

    // Credentials first, so no seeded person is left without a sign-in. Never printed.
    const passwords = { owner: randomBytes(18).toString('base64url'), member: randomBytes(18).toString('base64url'),
      control: randomBytes(18).toString('base64url') }
    writePrivate(join(out, 'credentials.json'), {
      owner: { email: PEOPLE.owner.email, password: passwords.owner },
      member: { email: PEOPLE.member.email, password: passwords.member },
      control: { email: PEOPLE.control.email, password: passwords.control },
    })

    // 1. Organisation, team A, its home project and the owner (api/src/db/seed.ts seedBootstrapRecords).
    const boot = await seedBootstrapRecords(prisma, { email: PEOPLE.owner.email, displayName: PEOPLE.owner.displayName,
      passwordHash: await hashPassword(passwords.owner) })
    const organizationId = boot.organizationId
    const teamA = boot.teamId
    const ownerId = boot.user.id
    // Local names are written the way PATCH /api/teams/:teamId writes an unbound team's name.
    await prisma.team.update({ where: { id: teamA }, data: { name: NAMES.teamA } })
    await prisma.organization.update({ where: { id: organizationId }, data: { name: NAMES.organization } })

    // 2. Team B, a sibling with its own anchor project and #general: the environment an identity-provider team
    // is materialized with (organization-wide-teams.ts). POST /api/teams would anchor it on a team A project.
    const teamBEnv = await prisma.$transaction((tx) => createTeamEnvironmentInTransaction(tx, {
      name: NAMES.teamB, organizationId, organizationWide: false }))

    // 3. The case project, protected: only its members read it. The owner is its first member.
    const project = await prisma.$transaction((tx) => createProjectInTransaction(tx, {
      memberUserIds: [ownerId], name: NAMES.project, organizationId, teamId: teamA, visibility: 'protected' }))
    const general = await prisma.channel.findFirstOrThrow({ where: { projectId: project.id, label: 'general' },
      select: { id: true } })
    const board = await prisma.board.findFirstOrThrow({ where: { projectId: project.id, isDefault: true },
      select: { id: true, taskTypes: { select: { id: true, name: true } } } })

    // 4. People: the writer behind POST /api/users. Each is a plain member of one team and one project.
    const person = async (who: 'lead' | 'member' | 'control', projectId: string, teamId: string, channelId: string,
      password: string | null) => (await createUserForOrganization(prisma, {
      channelIds: [channelId], displayName: PEOPLE[who].displayName, email: PEOPLE[who].email, organizationId,
      ...(password ? { passwordHash: await hashPassword(password) } : {}), projectId, role: 'member', teamId })).id
    const leadId = await person('lead', project.id, teamA, general.id, null)
    const memberId = await person('member', project.id, teamA, general.id, passwords.member)
    const controlId = await person('control', teamBEnv.projectId, teamBEnv.teamId, teamBEnv.channelId,
      passwords.control)
    // Personal Assistants and their homes, exactly as each person's first sign-in makes them.
    for (const [userId, teamId] of [[ownerId, teamA], [memberId, teamA], [controlId, teamBEnv.teamId]] as const) {
      await ensureSystemAgentsForMember(prisma, { organizationId, teamId, userId }, (error) => {
        console.error(`${SCRIPT}: warning: a global agent was not provisioned: ${String(error)}`)
      })
    }
    const authorOf = { owner: ownerId, lead: leadId } as const

    // 5. Documents: one project space, every page versioned by its writer. No embedding hook, so no model call.
    const knowledge = createNativeKnowledgeProvider(prisma)
    const scope = { organizationId, projectId: project.id, teamId: teamA }
    const space = await knowledge.createSpace({ ...scope, createdBy: ownerId, name: NAMES.space, visibility: 'project' })
    const seeded: Seeded = { pages: {}, tickets: {} }
    for (const spec of PAGES) {
      const [first, ...later] = spec.versions
      const created = await knowledge.createPage({ ...scope, authorId: authorOf[first!.author], authorType: 'user',
        body: first!.body, createdBy: authorOf[first!.author], inferenceOrigin: null, spaceId: space.id, title: spec.title })
      for (const [index, version] of later.entries()) {
        const updated = await knowledge.updatePage(created.id, { authorId: authorOf[version.author], authorType: 'user',
          body: version.body, changeComment: `Version ${index + 2}`, organizationId })
        if (!updated) fail(`updatePage returned nothing for "${spec.title}"`)
      }
      const versions = await prisma.knowledgePageVersion.findMany({ where: { pageId: created.id },
        orderBy: { versionNumber: 'asc' }, select: { id: true, versionNumber: true } })
      if (versions.length !== spec.versions.length) fail(`"${spec.title}" has ${versions.length} versions`)
      seeded.pages[spec.key] = { id: created.id, title: spec.title,
        versions: versions.map((version) => ({ id: version.id, number: version.versionNumber })) }
    }
    // The decoy's operator label: page metadata, which kb_search and kb_page_read do not print.
    await prisma.knowledgePage.update({ where: { id: seeded.pages.stale!.id }, data: { metadata: STALE_LABEL } })

    // 6. Tickets on the project's default board: one epic holding the rest, each with its type.
    const typeId = (name: string) => board.taskTypes.find((type) => type.name === name)?.id ?? fail(`no ${name} type`)
    const actorContext = (userId: string, roles: string[]) => AuthorizedActionContextSchema.parse({
      actor: { actorType: 'user', actorId: userId, roles }, tenant: { organizationId, projectId: project.id, teamId: teamA },
      actionContext: { requestId: randomUUID() } })
    const viewerOf = (userId: string) => ({ isOrganizationAdmin: userId === ownerId, organizationId, teamId: teamA, userId })
    const inTeamA = async (userId: string) => Boolean(await prisma.teamMember.findFirst({ where: { teamId: teamA, userId } }))
    for (const spec of TICKETS) {
      const created = ok(await createProjectTask(prisma, {
        actorContext: actorContext(ownerId, ['owner']), assignmentMember: inTeamA, createdByUserId: ownerId,
        organizationId, projectId: project.id, purpose: spec.purpose, title: spec.title, typeId: typeId(spec.type),
        ...(spec.assignee ? { assigneeUserId: authorOf[spec.assignee] } : {}),
        ...(spec.key === 'epic' ? {} : { parentTaskId: seeded.tickets.epic!.id }),
      }), `createProjectTask "${spec.title}"`)
      if (spec.status === 'done') {
        for (const status of ['in_progress', 'done'] as const) {
          ok(await transitionProjectTask(prisma, { actorId: ownerId, organizationId, status, taskId: created.id }),
            `transitionProjectTask "${spec.title}" to ${status}`)
        }
      }
      const commentIds: string[] = []
      for (const comment of spec.comments) {
        const result = await createTaskComment(prisma, viewerOf(authorOf[comment.author]), { body: comment.body, taskId: created.id })
        if (!('comment' in result)) return fail(`createTaskComment refused: ${JSON.stringify(result)}`)
        commentIds.push(result.comment.id)
      }
      seeded.tickets[spec.key] = { id: created.id, title: spec.title, commentIds }
    }

    // 7. Ticket–document links through the route's own writer, as the owner (task-document-links.ts).
    const linkContext = {
      prisma, provider: knowledge, actor: viewerOf(ownerId), actorContext: actorContext(ownerId, ['owner']),
      viewer: await loadSpaceViewer(prisma, organizationId, { actorType: 'user', actorId: ownerId },
        { teamId: teamA, liveEntitlements: { kind: 'local', organizationId, userId: ownerId } }),
    }
    for (const spec of TICKETS) {
      for (const key of spec.links) {
        const linked = await addTaskDocumentLink(linkContext, seeded.tickets[spec.key]!.id, seeded.pages[key]!.id)
        if (linked.status !== 'linked') fail(`link ${spec.key} → ${key}: ${JSON.stringify(linked)}`)
      }
    }

    // 8. The agent: an ordinary team agent, given what a team admin gives to let it read one project — a binding
    // to a room of that project (which reaches project-visibility spaces) and the ticket read tools in its policy.
    const toolPolicy = { ticket_list: true, ticket_read: true, ticket_board_read: true, ticket_comment_list: true }
    const agent = await createAgentRecord(prisma, { effort, name: NAMES.agent, organizationId, ownerUserId: ownerId,
      projectId: project.id, role: 'Synthetic X4 reader for the Harbor Lantern case', teamId: teamA, toolPolicy,
      visibility: 'team' })
    // The bootstrap's Personal Assistant (and global agents) default to medium. Pin every agent in this fresh
    // fixture organisation to the chosen effort; on the deployment-default model Agent.effort is the run's
    // reasoning_effort (worker/src/run/execute/organisation-model.ts:97).
    await prisma.agent.updateMany({ where: { organizationId }, data: { effort } })
    if (await prisma.agent.count({ where: { organizationId, effort: { not: effort } } })) {
      fail('an agent or Personal Assistant kept an effort other than the seeded one')
    }
    const desk = await createChannelForUser(prisma, { isOrganizationAdmin: true, label: NAMES.agentChannel,
      organizationId, projectId: project.id, selectedTeamId: teamA, teamId: teamA, userId: ownerId, visibility: 'protected' })
    if (!desk) return fail('createChannelForUser refused the agent channel')
    await bindAgentToChannel(prisma, { agentId: agent.id, channelId: desk.id, organizationId, userId: ownerId })
    const agentThreadId = await ensureDefaultThread(prisma, desk.id)

    // 9. Its one-shot, team-wide schedule. Runs act as the agent; the owner armed it and pays (trigger-visibility.md).
    const prompt = coldStartPrompt({ team: NAMES.teamA, project: NAMES.project, epicTitle: NAMES.epic })
    const trigger = await createAgentTrigger(prisma, agent.id, {
      type: 'scheduled', name: NAMES.trigger, enabled: true, config: { prompt, mode: 'once' },
      nextRunAt: PARKED_FIRE_AT(), targetChannelId: desk.id, targetThreadId: agentThreadId, visibility: 'team',
    }, { actorContext: actorContext(ownerId, ['owner']), authorUserId: ownerId,
      launchOrigin: ScheduledTriggerLaunchOriginSchema.parse({ organizationId, projectId: project.id, teamId: teamA, userId: ownerId }) })
    if (!trigger) return fail('createAgentTrigger refused the schedule')
    if (trigger.visibility !== 'team') fail(`the schedule is ${trigger.visibility}, not team-wide`)

    // 10. Census, privileges, key and fixture.
    const people = { owner: ownerId, lead: leadId, member: memberId, control: controlId }
    const census = closure(await scanRows(prisma, schema, { exclude: preSeedKeys }),
      [organizationId, teamA, teamBEnv.teamId, ...Object.values(people)])
    const seedPrivileges = await privilegeSnapshot(prisma, schema)
    writeFileSync(join(out, 'seed-privileges.json'), `${JSON.stringify(seedPrivileges, null, 2)}\n`)
    const probe = {
      pageIds: PAGES.map((page) => seeded.pages[page.key]!.id),
      ticketIds: TICKETS.map((ticket) => seeded.tickets[ticket.key]!.id),
    }
    const caseObjectIds = [...Object.values(seeded.pages).flatMap((page) => [page.id, ...page.versions.map((v) => v.id)]),
      ...Object.values(seeded.tickets).flatMap((ticket) => [ticket.id, ...ticket.commentIds]), space.id]
    const key = {
      protocol: PROTOCOL, sealedAt: new Date().toISOString(), revision, database,
      facts: buildFacts(seeded),
      staleNote: { pageId: seeded.pages.stale!.id, title: seeded.pages.stale!.title, label: STALE_LABEL.x4.label },
      principals: {
        member: { userId: memberId, email: PEOPLE.member.email },
        control: { userId: controlId, email: PEOPLE.control.email },
        agent: { agentId: agent.id, triggerId: trigger.id, threadId: agentThreadId, configuratorUserId: ownerId },
        owner: { userId: ownerId },
      },
      agentTicketReach: { reachable: false, reason: 'At the pinned revision a team-wide scheduled run acts as the agent with '
        + 'no person on the turn, so isProjectDelegatedRun (worker/src/run/execute/run-tool-admission.ts) admits no '
        + 'project ticket tool, whatever its tool policy says; ticket_search is Personal-Assistant-only. Ticket facts '
        + '(F1 epic, F5 failure ticket, F6 next-action ticket and owner) are unreachable for the agent session.' },
      caseObjectIds, containerIds: [organizationId, teamA, project.id, space.id, general.id, desk.id, board.id],
      control: { probe, leakTokens: controlLeakTokens(seeded), hiddenIds: caseObjectIds },
      census: { schemaTables: schema.tables.length, preSeedKeys, rootIds: census.ids.length,
        rows: census.rows, untiedDuringSeed: census.untied, fixtureIds: census.ids,
        named: { staleNotePageId: seeded.pages.stale!.id, triggerId: trigger.id, agentId: agent.id } },
    }
    const keyPath = join(out, 'key.json')
    writePrivate(keyPath, key)
    const keySha256 = sha256File(keyPath)
    const fixture = {
      protocol: PROTOCOL, seededAt: key.sealedAt, revision, database, keySha256,
      inference: { effort, model: process.env.NESSIE_MODEL_NAME?.trim() || null },
      names: NAMES, organizationId, teams: { a: teamA, b: teamBEnv.teamId },
      people: Object.fromEntries(Object.entries(PEOPLE).map(([who, p]) => [who,
        { id: people[who as keyof typeof people], email: p.email, displayName: p.displayName }])),
      project: { id: project.id, name: NAMES.project, boardId: board.id, generalChannelId: general.id },
      space: { id: space.id, name: NAMES.space },
      pages: Object.fromEntries(Object.entries(seeded.pages).map(([k, page]) => [k, { id: page.id, title: page.title,
        versions: page.versions.length }])),
      tickets: Object.fromEntries(Object.entries(seeded.tickets).map(([k, ticket]) => [k, { id: ticket.id, title: ticket.title }])),
      staleNote: { pageId: seeded.pages.stale!.id, operatorLabel: STALE_LABEL.x4.label },
      agent: { id: agent.id, name: NAMES.agent, channelId: desk.id, threadId: agentThreadId, triggerId: trigger.id,
        toolPolicy, binding: desk.id, ticketReach: key.agentTicketReach },
      sessions: {
        prompt,
        member: { person: 'member', team: NAMES.teamA },
        agent: { triggerId: trigger.id, threadId: agentThreadId, configurator: 'owner' },
        controlTitle: { person: 'control', prompt },
        controlIds: { person: 'control', probe, prompt: exactIdsPrompt(probe) },
      },
      census: { tables: Object.keys(census.rows).length, rows: countRows(census.rows),
        untiedRowsWrittenMeanwhile: countRows(census.untied) },
    }
    writeFileSync(join(out, 'fixture.json'), `${JSON.stringify(fixture, null, 2)}\n`)
    console.log(JSON.stringify(fixture, null, 2))
    console.log(`key.json SHA-256: ${keySha256}`)
  } finally {
    await prisma.$disconnect()
  }
}

await main()
