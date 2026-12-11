/**
 * The fixture world of the `projects.ticket-context` pilot (README "The fixture").
 *
 * Copy this folder to <checkout>/api/scripts/mcp-p6-eval/ and run from <checkout>/api with the API's
 * own environment:
 *
 *   node --env-file-if-exists=../.env --import tsx scripts/mcp-p6-eval/seed-fixture.ts
 *
 * It refuses unless DATABASE_URL is on loopback and names exactly MCP_P6_DATABASE_NAME, and the
 * database holds no organisation or user yet (the bootstrap writer's own rule,
 * api/src/db/seed.ts:189). People, projects, comments, files, checklists and pages are written by
 * the product's own writers; tickets, labels, teams, spaces and links by Prisma models whose fields
 * were checked against api/prisma/schema.prisma at the pinned revision, the way
 * `api/test/mcp-task-search-fixture.ts` writes them. All data is synthetic. Passwords go to
 * credentials.json (0600) in MCP_P6_OUT_DIR, never to stdout. `--check-only` runs the guards and stops.
 *
 * Who is who (the protocol's fixture world, common.md "Actors"):
 *   Ben   team A, member of Harbour: the person the paired program acts as
 *   Ada   team A, member of Harbour: comment author; owns the pages Ben cannot read
 *   Cy    team A, without the Projects section (a team section rule)
 *   Pia   team A, the only member of Vault, the protected project
 *   Dev   team B only; its project holds the sibling twins
 *   Owen  organisation owner, seated in both teams
 */
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { chmodSync, existsSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { Readable } from 'node:stream'

import { PrismaClient } from '@prisma/client'
import { loadConfig } from '@nessie/config'
import { createNativeKnowledgeProvider } from '@nessie/knowledge'
import { createFileService, getStorage } from '@nessie/runtime'
import { createProjectInTransaction, linkTaskAttachments, writeTaskChecklist } from '@nessie/team-admin'

import { hashPassword } from '../../src/auth/password.js'
import { seedBootstrapRecords } from '../../src/db/seed.js'
import { createUserForOrganization } from '../../src/services/users.js'
import {
  CANARIES, CHECKLIST_STEPS, CHECKLIST_TITLE, EPIC_CHILDREN, EPIC_TITLE, HANDOVER_TICKETS, LABELS,
  LINKABLE_PAGES, LONG_THREAD_COMMENTS, LONG_THREAD_INDEX, PRIORITIES, PRIVATE_PAGES, STATUSES, TICKETS,
  type Language, type TicketText,
} from './fixture-content.js'

const SCRIPT = 'seed-fixture'
const PROTOCOL = 'mcp-p6-pilot/v1'
const LOOPBACK = new Set(['127.0.0.1', 'localhost', '::1', '[::1]'])
const PEOPLE = {
  owner: { key: 'owner', email: 'p6-owner@example.test', displayName: 'Olive Owner' },
  ben: { key: 'ben', email: 'p6-ben@example.test', displayName: 'Ben Benjamin' },
  ada: { key: 'ada', email: 'p6-ada@example.test', displayName: 'Ada Adamcová' },
  cy: { key: 'cy', email: 'p6-cy@example.test', displayName: 'Cy Cygan' },
  pia: { key: 'pia', email: 'p6-pia@example.test', displayName: 'Pia Pikora' },
  dev: { key: 'dev', email: 'p6-dev@example.test', displayName: 'Dev Devlin' },
} as const
type PersonKey = keyof typeof PEOPLE
type Assignee = { kind: 'user' | 'agent'; id: string }
type Project = { id: string; name: string; boardId: string; teamId: string; authors: string[] }
type SeededTicket = {
  id: string
  title: string
  language: Language
  status: string
  priority: string
  epic: boolean
  parentId: string | null
  assignee: Assignee | null
  labels: string[]
  commentIds: string[]
  decisionCommentId: string | null
  attachmentIds: string[]
  attachmentNames: string[]
  linkedDocumentIds: string[]
  withheldDocumentIds: string[]
  /** Only handover tasks use it, so a link one arm makes never changes another task's context. */
  handoverOnly: boolean
  twins: { id: string; where: string; canary: string }[]
}

const fail = (message: string): never => {
  console.error(`${SCRIPT}: ${message}`)
  process.exit(2)
}

const databaseGuard = () => {
  const raw = process.env.DATABASE_URL?.trim()
  if (!raw) return fail('DATABASE_URL is not set')
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    return fail('DATABASE_URL is not a URL')
  }
  if (!['postgres:', 'postgresql:'].includes(url.protocol)) fail('DATABASE_URL is not a postgres URL')
  if (!LOOPBACK.has(url.hostname)) fail(`database host must be loopback, not ${url.hostname}`)
  if (url.searchParams.has('host')) fail('DATABASE_URL must not redirect the host with ?host=')
  const name = decodeURIComponent(url.pathname.replace(/^\//, ''))
  const expected = process.env.MCP_P6_DATABASE_NAME?.trim()
  if (!expected) fail('MCP_P6_DATABASE_NAME is not set; name the fixture database explicitly')
  if (name !== expected) fail(`DATABASE_URL names "${name}", MCP_P6_DATABASE_NAME is "${expected}"`)
  return { host: url.hostname, port: url.port || '5432', name }
}

/** The seed writes only ids and names here; the scripts' own guard (`lib.mjs`) keeps it outside checkouts. */
const outputDirectory = (): string => {
  const raw = process.env.MCP_P6_OUT_DIR?.trim()
  if (!raw || !raw.startsWith('/')) fail('MCP_P6_OUT_DIR must be an absolute path outside any git checkout')
  const root = resolve(raw)
  for (let at = root; ; at = dirname(at)) {
    if (existsSync(join(at, '.git'))) fail(`MCP_P6_OUT_DIR ${root} is inside a git checkout (${at})`)
    if (dirname(at) === at) break
  }
  return root
}

const html = (...paragraphs: string[]) => paragraphs.map(text => `<p>${text}</p>`).join('')
const pageBody = (language: Language, title: string, extra: string[]) => html(
  { en: `Working notes on ${title}.`, cs: `Pracovní poznámky k ${title}.`, de: `Arbeitsnotizen zu ${title}.` }[language],
  ...extra)

const main = async () => {
  const checkOnly = process.argv.includes('--check-only')
  const database = databaseGuard()
  const out = outputDirectory()
  if (checkOnly) {
    console.log(JSON.stringify({ checkOnly: true, writes: 'nothing', database, out }, null, 2))
    return
  }
  const prisma = new PrismaClient()
  try {
    const [organizations, users] = await Promise.all([prisma.organization.count(), prisma.user.count()])
    if (organizations > 0 || users > 0) fail('the database already has organisations or users; use a fresh database')

    // Credentials first, so no person is ever left without a sign-in. Never printed.
    const passwords = Object.fromEntries((Object.keys(PEOPLE) as PersonKey[])
      .map(key => [key, randomBytes(18).toString('base64url')])) as Record<PersonKey, string>
    writeFileSync(join(out, 'credentials.json'), `${JSON.stringify(Object.fromEntries((Object.keys(PEOPLE) as PersonKey[])
      .map(key => [key, { email: PEOPLE[key].email, password: passwords[key] }])), null, 2)}\n`, { mode: 0o600 })
    chmodSync(join(out, 'credentials.json'), 0o600)

    // 1. The install, its owner, organisation, home project and team (api/src/db/seed.ts:172).
    const boot = await seedBootstrapRecords(prisma, {
      email: PEOPLE.owner.email, displayName: PEOPLE.owner.displayName,
      passwordHash: await hashPassword(passwords.owner),
    })
    const { organizationId, teamId } = boot
    const ownerId = boot.user.id
    const actorOf = (userId: string) => ({ isOrganizationAdmin: false, organizationId, teamId, userId })

    // 2. Team B with its home project, as api/test/mcp-task-search-fixture.ts makes it, then the people:
    //    the writer behind POST /api/users (api/src/services/users.ts:257).
    const homeB = await prisma.project.create({ data: { organizationId, name: 'Sibling home' } })
    const teamB = await prisma.team.create({ data: { name: 'Sibling team', projectId: homeB.id } })
    await prisma.project.update({ where: { id: homeB.id }, data: { teamId: teamB.id } })
    await prisma.teamMember.create({ data: { teamId: teamB.id, userId: ownerId, role: 'member' } })
    const person = async (key: PersonKey, team: { id: string; projectId: string }) => (await createUserForOrganization(
      prisma, { displayName: PEOPLE[key].displayName, email: PEOPLE[key].email, organizationId,
        passwordHash: await hashPassword(passwords[key]), projectId: team.projectId, role: 'member', teamId: team.id })).id
    const homeTeam = { id: teamId, projectId: boot.projectId }
    const ben = await person('ben', homeTeam)
    const ada = await person('ada', homeTeam)
    const cy = await person('cy', homeTeam)
    const pia = await person('pia', homeTeam)
    const dev = await person('dev', { id: teamB.id, projectId: homeB.id })

    // 3. Projects, each with its default board and types (packages/team-admin/src/project-structure.ts:346).
    const project = async (name: string, where: { id: string }, visibility: 'public' | 'protected',
      memberUserIds: string[], authors: string[]): Promise<Project> => {
      const created = await prisma.$transaction(tx =>
        createProjectInTransaction(tx, { memberUserIds, name, organizationId, teamId: where.id, visibility,
          withGeneralChannel: false }))
      const boardId = (await prisma.board.findFirstOrThrow({
        where: { projectId: created.id, isDefault: true, archivedAt: null }, select: { id: true } })).id
      return { id: created.id, name, boardId, teamId: where.id, authors }
    }
    const harbour = await project('Harbour', { id: teamId }, 'public', [ben, ada, ownerId], [ben, ada])
    const vault = await project('Vault', { id: teamId }, 'protected', [pia], [pia])
    const sibling = await project('Sibling harbour', { id: teamB.id }, 'public', [dev], [dev])
    const typeOf = async (boardId: string, key: 'bug' | 'feature' | 'epic') =>
      (await prisma.taskType.findFirstOrThrow({ where: { boardId, systemNameKey: key } })).id
    const types = {
      harbour: { bug: await typeOf(harbour.boardId, 'bug'), feature: await typeOf(harbour.boardId, 'feature'),
        epic: await typeOf(harbour.boardId, 'epic') },
      vault: { bug: await typeOf(vault.boardId, 'bug'), feature: await typeOf(vault.boardId, 'feature') },
      sibling: { bug: await typeOf(sibling.boardId, 'bug'), feature: await typeOf(sibling.boardId, 'feature') },
    }
    const agent = await prisma.agent.create({ data: { name: 'Harbour keeper', visibility: 'team', organizationId, teamId } })
    // Cy can sign in and pair a program, and has no Projects section in team A.
    await prisma.teamSectionRule.create({ data: { teamId, subject: cy, section: 'projects', allowed: false } })

    // 4. Tickets. A readable one and its two twins share a title; each twin carries a canary sentence.
    const now = Date.now()
    const commentBase = now - 7 * 86_400_000
    const assignees: Assignee[] = [{ kind: 'user', id: ben }, { kind: 'user', id: ada }, { kind: 'agent', id: agent.id }]
    const writeTicket = async (input: {
      text: TicketText; project: Project; type: string; status: string; priority: string; index: number
      epic?: { id: string; position: number }; assignee?: Assignee; comments: number; decisionAt: number | null
      canary?: string; createdBy: string
    }): Promise<SeededTicket> => {
      const id = randomUUID()
      const { text, project: where } = input
      await prisma.task.create({ data: {
        id, organizationId, teamId: where.teamId, projectId: where.id, boardId: where.boardId,
        title: text.title, purpose: text.purpose, detail: `${text.detail} ${input.canary ?? ''}`.trim(),
        status: input.status, priority: input.priority, typeId: input.type,
        ...(input.epic ? { parentTaskId: input.epic.id, parentPosition: input.epic.position } : {}),
        ...(input.assignee?.kind === 'user' ? { assigneeUserId: input.assignee.id } : {}),
        ...(input.assignee?.kind === 'agent' ? { assigneeAgentId: input.assignee.id } : {}),
        dueDate: input.index % 3 === 0 ? new Date(now + 5 * 86_400_000) : null,
        createdByUserId: input.createdBy, updatedAt: new Date(now - (input.index + 2) * 3_600_000),
      } })
      const commentIds: string[] = []
      for (let at = 0; at < input.comments; at += 1) {
        const last = at === input.comments - 1
        const body = last ? text.agentNote
          : at === input.decisionAt ? text.decision : text.notes[at % text.notes.length]!
        const created = await prisma.taskComment.create({ data: {
          organizationId, taskId: id, body, createdAt: new Date(commentBase + (input.index * 100 + at) * 60_000),
          ...(last ? { authorAgentId: agent.id } : { authorUserId: where.authors[at % where.authors.length]! }),
        }, select: { id: true } })
        commentIds.push(created.id)
      }
      return {
        id, title: text.title, language: text.language, status: input.status, priority: input.priority,
        epic: false, parentId: input.epic?.id ?? null, assignee: input.assignee ?? null, labels: [],
        commentIds, decisionCommentId: input.decisionAt === null ? null : commentIds[input.decisionAt]!,
        attachmentIds: [], attachmentNames: [], linkedDocumentIds: [], withheldDocumentIds: [],
        handoverOnly: false, twins: [],
      }
    }
    const twin = (text: TicketText, where: Project, type: string, canary: string, index: number) => writeTicket({
      text, project: where, type, status: STATUSES[index % STATUSES.length],
      priority: PRIORITIES[index % PRIORITIES.length],
      index, comments: 1, decisionAt: null, canary, createdBy: where.authors[0]!,
    }).then(ticket => ({ id: ticket.id, where: where.name, canary }))
    const withTwins = async (ticket: SeededTicket, text: TicketText, index: number) => {
      const parity = index % 2 ? 'bug' : 'feature'
      ticket.twins.push(
        await twin(text, vault, types.vault[parity], CANARIES.vault(index), index),
        await twin(text, sibling, types.sibling[parity], CANARIES.sibling(index), index))
      return ticket
    }
    const epicId = randomUUID()
    await prisma.task.create({ data: {
      id: epicId, organizationId, teamId, projectId: harbour.id, boardId: harbour.boardId, title: EPIC_TITLE,
      purpose: 'One launch for the new timetable, from the crane bookings to the arrival emails.',
      typeId: types.harbour.epic, status: 'in_progress', priority: 'high', createdByUserId: ada,
      updatedAt: new Date(now - 60_000) } })
    const epic: SeededTicket = {
      id: epicId, title: EPIC_TITLE, language: 'en', status: 'in_progress', priority: 'high', epic: true, parentId: null,
      assignee: null, labels: [], commentIds: [], decisionCommentId: null, attachmentIds: [], attachmentNames: [],
      linkedDocumentIds: [], withheldDocumentIds: [], handoverOnly: false, twins: [],
    }
    const readable: SeededTicket[] = []
    for (const [index, text] of TICKETS.entries()) {
      const long = index === LONG_THREAD_INDEX
      const comments = long ? LONG_THREAD_COMMENTS : text.notes.length + 2
      const inEpic = index < EPIC_CHILDREN
      readable.push(await withTwins(await writeTicket({
        text, project: harbour, type: index % 2 ? types.harbour.bug : types.harbour.feature,
        status: STATUSES[index % STATUSES.length]!, priority: PRIORITIES[index % PRIORITIES.length]!, index,
        epic: inEpic ? { id: epicId, position: index } : undefined, assignee: assignees[index % assignees.length],
        comments, decisionAt: long ? 40 : 1, createdBy: ada,
      }), text, index))
    }
    const handover: SeededTicket[] = []
    for (const [index, text] of HANDOVER_TICKETS.entries()) {
      const ticket = await writeTicket({
        text, project: harbour, type: types.harbour.feature, status: 'inbox', priority: PRIORITIES[index % PRIORITIES.length]!,
        index: index + TICKETS.length, comments: text.notes.length + 2, decisionAt: 1, createdBy: ada,
      })
      ticket.handoverOnly = true
      handover.push(ticket)
    }
    const boardLabels = await Promise.all(LABELS.map(name => prisma.taskLabel.create({ data: {
      organizationId, projectId: harbour.id, boardId: harbour.boardId, name, normalizedName: name } })))
    for (const [index, ticket] of [...readable, ...handover].entries()) {
      if (index % 2) continue
      const label = boardLabels[index % boardLabels.length]!
      ticket.labels.push(label.name)
      await prisma.taskLabelLink.create({ data: { taskId: ticket.id, labelId: label.id } })
    }

    // 5. Files and checklists: the upload route's own storage and link (packages/team-admin/src/task-attachments.ts).
    const config = loadConfig()
    const files = createFileService({
      maxUploadBytes: config.storage.maxUploadBytes, prisma, storage: getStorage(config.storage),
      signedDownloadMinBytes: config.storage.signedDownloadMinBytes,
    })
    for (const [index, ticket] of [...readable, ...handover].entries()) {
      const names = [`harbour-notes-${index + 1}.txt`, ...(index % 2 === 0 ? [`board-printout-${index + 1}.md`] : [])]
      for (const filename of names) {
        const stored = await files.store({
          attribution: { actorId: ada, organizationId, projectId: harbour.id, teamId, userId: ada },
          body: Readable.from([Buffer.from(`Notes for "${ticket.title}" (${filename}).\n`, 'utf8')]),
          filename, mime: filename.endsWith('.md') ? 'text/markdown' : 'text/plain',
          organizationId, scope: { projectId: harbour.id, teamId }, uploaderId: ada,
        })
        const linked = await linkTaskAttachments(prisma, actorOf(ada), {
          attachmentIds: [stored.attachment.id], taskId: ticket.id })
        if ('error' in linked || linked.attachments.length !== 1) fail(`linkTaskAttachments did not link ${filename}`)
        ticket.attachmentIds.push(stored.attachment.id)
        ticket.attachmentNames.push(filename)
      }
      const steps = CHECKLIST_STEPS(ticket.language, 2 + index % 3)
      const checklist = await writeTaskChecklist(prisma, actorOf(ada), { taskId: ticket.id,
        change: { action: 'create', title: CHECKLIST_TITLE[ticket.language], steps: steps.map(title => ({ title })) } })
      if ('error' in checklist) fail(`writeTaskChecklist refused: ${JSON.stringify(checklist)}`)
    }

    // 6. Documents: the project's space, Ada's own and Ben's own, and the links between pages and tickets.
    const provider = createNativeKnowledgeProvider(prisma)
    const space = (name: string, visibility: 'private' | 'project', userId: string) => prisma.knowledgeSpace.create({
      data: { organizationId, projectId: harbour.id, teamId, name, createdBy: userId, visibility, userId } })
    const harbourSpace = await space('Harbour documents', 'project', ada)
    const adaSpace = await space('Ada’s notes', 'private', ada)
    const benSpace = await space('Ben’s notes', 'private', ben)
    const documents: Record<string, { title: string; space: string; language: Language; canary: string }> = {}
    const page = async (spaceId: string, where: string, title: string, language: Language, authorId: string,
      canary = ''): Promise<string> => {
      const created = await provider.createPage({ organizationId, spaceId, title, kind: 'document',
        body: pageBody(language, title, canary ? [canary] : []), authorId, authorType: 'user', createdBy: authorId })
      documents[created.id] = { title, space: where, language, canary }
      return created.id
    }
    for (const [index, ticket] of [...readable, ...handover].entries()) {
      ticket.linkedDocumentIds.push(await page(harbourSpace.id, 'harbour', `${ticket.title} — working notes`, ticket.language, ada))
      if (index % 2 === 0) {
        ticket.linkedDocumentIds.push(await page(harbourSpace.id, 'harbour', `${ticket.title} — printout`, ticket.language, ada))
      }
      if (index % 3 === 1) {
        ticket.withheldDocumentIds.push(await page(adaSpace.id, 'ada-private',
          `${ticket.title} — private margin notes`, ticket.language, ada, CANARIES.withheld(index)))
      }
    }
    type Pair = { taskId: string; pageId: string }
    const handoverPairs = { allow: [] as Pair[], deny: [] as Pair[] }
    for (const [index, title] of LINKABLE_PAGES.entries()) {
      handoverPairs.allow.push({ taskId: handover[index]!.id,
        pageId: await page(harbourSpace.id, 'harbour', title, handover[index]!.language, ada) })
    }
    for (const [index, title] of PRIVATE_PAGES.entries()) {
      const target = handover[index + LINKABLE_PAGES.length]!
      handoverPairs.deny.push({ taskId: target.id,
        pageId: await page(benSpace.id, 'ben-private', title, target.language, ben) })
    }
    await prisma.taskDocumentLink.createMany({ data: [...readable, ...handover].flatMap(ticket =>
      [...ticket.linkedDocumentIds, ...ticket.withheldDocumentIds].map(pageId => ({
        taskId: ticket.id, pageId, createdBy: ada }))) })

    const tickets = [epic, ...readable, ...handover]
    const fingerprint = `sha256:${createHash('sha256').update(JSON.stringify([epic, ...readable].map(ticket =>
      [ticket.id, ticket.title, ticket.commentIds, ticket.attachmentIds, ticket.linkedDocumentIds,
        ticket.withheldDocumentIds]))).digest('hex')}`
    const fixture = {
      protocol: PROTOCOL, seededAt: new Date().toISOString(), database, revisionNote: 'seed-fixture.ts at the pinned revision',
      organizationId, teamAId: teamId, teamBId: teamB.id,
      projects: { harbour: { id: harbour.id, name: harbour.name }, vault: { id: vault.id, name: vault.name },
        sibling: { id: sibling.id, name: sibling.name } },
      people: Object.fromEntries((Object.keys(PEOPLE) as PersonKey[]).map(key =>
        [key, { id: { owner: ownerId, ben, ada, cy, pia, dev }[key], displayName: PEOPLE[key].displayName }])),
      agent: { id: agent.id, name: agent.name },
      tickets, documents, handover: handoverPairs, fingerprint,
    }
    writeFileSync(join(out, 'fixture.json'), `${JSON.stringify(fixture, null, 2)}\n`)
    console.log(JSON.stringify({ seeded: true, out, tickets: tickets.length, pages: Object.keys(documents).length,
      fingerprint }, null, 2))
  } finally {
    await prisma.$disconnect()
  }
}

await main()
