import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { Prisma, PrismaClient } from '@prisma/client'
import { createNativeKnowledgeProvider, type KnowledgePageKind } from '@nessie/knowledge'
import { createUoaHumanAdmission, prepareActorHumanAuthority } from '@nessie/runtime'
import { EMBEDDING_DIMENSIONS, type AuthorizedActionContext } from '@nessie/schemas'

import type { McpToolContext } from '../src/mcp/tool-context.js'
import { createKnowledgeAccess } from '../src/routes/knowledge-base-access.js'
import { seedDefaultPolicies } from '../src/services/policy-seed.js'
import { checkPolicy } from '../src/services/policy.js'

/**
 * One organisation with two teams for `nessie_doc_list`. Team A's Harbour
 * project holds the Ledger space, with 1,000 pages, and the Lockers space,
 * with 80. Each block of 25 is a root folder with a sub-folder, documents in
 * both and documents at the root, with files, spreadsheets and packages among
 * them. Pam reads one Lockers page in its published form only: its later draft
 * was written from the Protected roster project, which Ben joins and she does
 * not. Team B's Dev has the Sister harbour space, and Pam a private one.
 *
 * The hidden candidates `addHiddenPages` makes share the visible positions: a
 * twin right behind every page of all three spaces, behind a source only Pam
 * can read, and more pages in Pam's private space.
 */
export const LEDGER_PAGES = 1_000
export const LOCKERS_PAGES = 80
export const SISTER_PAGES = 300

const SUBJECTS = [
  'Harbour budget', 'Fuel delivery schedule', 'Lighthouse maintenance plan', 'Keeper rota', 'Safety checklist',
  'North pier inspection', 'Crew records', 'Insurance renewal', 'Dredging permit', 'Visitor log',
  'Crane service report', 'Winter storm procedure', 'Mooring fees', 'Salvage claim', 'Pilot station roster',
  'Dry dock booking', 'Buoy replacement', 'Tide table corrections', 'Warehouse inventory', 'Radio licence',
  'Waste removal contract', 'Fog signal test', 'Quay lighting audit', 'Emergency contact list',
] as const

export type SeededPage = {
  id: string
  title: string
  kind: KnowledgePageKind
  /** The parent's place in the same array; null at the root of the space. */
  parent: number | null
  /** Even, so a twin can take the odd place behind a page. */
  position: number
  published: boolean
  versionId: string | null
}

/** `count` pages from `offset`. */
const specPages = (count: number, offset = 0): SeededPage[] => Array.from({ length: count }, (_, at) => {
  const index = offset + at
  const local = index % 25
  const subject = SUBJECTS[index % SUBJECTS.length]
  const folder = local <= 1
  const kind: KnowledgePageKind = folder ? 'folder'
    : index % 37 === 5 ? 'file' : index % 53 === 9 ? 'spreadsheet' : index % 97 === 11 ? 'package' : 'document'
  const root = at - local
  return {
    id: randomUUID(),
    title: folder ? `${subject} file ${String(Math.floor(index / 25) + 1).padStart(2, '0')}`
      : `${subject} ${String(index + 1).padStart(3, '0')}`,
    kind,
    parent: local === 0 || local >= 17 ? null : root,
    position: 2 * local,
    published: !folder && index % 7 === 3,
    versionId: folder ? null : randomUUID(),
  }
})

export type Seat = 'ben:a' | 'pam:a' | 'owen:a' | 'owen:b' | 'dev:b'

export const seedDocumentListWorld = async () => {
  const prisma = new PrismaClient()
  const provider = createNativeKnowledgeProvider(prisma)
  const suffix = randomUUID().slice(0, 8)
  const people = await Promise.all(['Ben Novák', 'Pam Smith', 'Owen Admin', 'Dev Rao'].map(displayName =>
    prisma.user.create({ data: { displayName, email: `${randomUUID()}@doc-list.test` } })))
  const [ben, pam, owen, dev] = people as [typeof people[number], typeof people[number], typeof people[number],
    typeof people[number]]
  const org = await prisma.organization.create({ data: { name: `doc-list-${suffix}` } })
  await prisma.organizationMember.createMany({ data: [
    { organizationId: org.id, userId: ben.id, role: 'member' },
    { organizationId: org.id, userId: pam.id, role: 'member' },
    { organizationId: org.id, userId: owen.id, role: 'owner' },
    { organizationId: org.id, userId: dev.id, role: 'member' },
  ] })
  const team = async (name: string, members: string[]) => {
    const home = await prisma.project.create({ data: { organizationId: org.id, name: `${name} home` } })
    const created = await prisma.team.create({ data: { name, projectId: home.id } })
    await prisma.project.update({ where: { id: home.id }, data: { teamId: created.id } })
    await prisma.teamMember.createMany({ data: members.map(userId => ({ teamId: created.id, userId })) })
    return { teamId: created.id, homeId: home.id }
  }
  const a = await team(`Harbour ${suffix}`, [ben.id, pam.id, owen.id])
  const b = await team(`Sister harbour ${suffix}`, [dev.id, owen.id])
  const project = async (teamId: string, name: string, visibility?: 'protected') => (await prisma.project.create({
    data: { organizationId: org.id, teamId, name, ...(visibility ? { visibility } : {}) } })).id
  const projectA = await project(a.teamId, 'Harbour')
  const projectB = await project(b.teamId, 'Sister harbour')
  const protectedProject = await project(a.teamId, 'Protected roster', 'protected')
  await prisma.projectMember.createMany({ data: [
    { projectId: projectA, userId: ben.id, role: 'member' },
    { projectId: projectA, userId: pam.id, role: 'member' },
    { projectId: projectB, userId: dev.id, role: 'member' },
    { projectId: protectedProject, userId: ben.id, role: 'member' },
  ] })
  await seedDefaultPolicies(prisma, org.id, owen.id)

  const space = async (name: string, projectId: string, teamId: string, createdBy: string,
    visibility: 'private' | 'project' = 'project') => (await prisma.knowledgeSpace.create({ data: {
    organizationId: org.id, projectId, teamId, name, createdBy, visibility,
    ...(visibility === 'private' ? { userId: createdBy } : {}) } })).id

  /**
   * Pages and their first versions in bulk: a listing reads neither the change
   * journal nor the index. A page points at its published version and a version
   * at its page, so the pages go in first and the published link last.
   */
  const seed = async (spaceId: string, projectId: string, teamId: string, author: string, specs: SeededPage[],
    restrictedTo?: string) => {
    const at = new Date(Date.now() - specs.length * 1_000)
    await prisma.knowledgePage.createMany({ data: specs.map((spec, index) => ({
      id: spec.id, organizationId: org.id, projectId, teamId, spaceId, title: spec.title, kind: spec.kind,
      parentPageId: spec.parent === null ? null : specs[spec.parent]!.id, position: spec.position, createdBy: author,
      status: spec.kind === 'folder' || spec.published ? 'published' : 'draft',
      updatedAt: new Date(at.getTime() + index * 1_000),
    })) })
    const versions = specs.filter(spec => spec.versionId !== null)
    await prisma.knowledgePageVersion.createMany({ data: versions.map((spec, index) => ({
      id: spec.versionId!, pageId: spec.id, versionNumber: 1, body: `<p>${spec.title}</p>`,
      authorType: 'user' as const, authorId: author, createdAt: new Date(at.getTime() + index * 1_000),
    })) })
    const published = specs.filter(spec => spec.published)
    if (published.length) await prisma.$executeRaw(Prisma.sql`
      UPDATE knowledge_pages p SET published_version_id = v.version_id
        FROM (VALUES ${Prisma.join(published.map(spec => Prisma.sql`(${spec.id}::uuid, ${spec.versionId}::uuid)`))})
             AS v(page_id, version_id)
       WHERE p.id = v.page_id`)
    if (restrictedTo) await prisma.knowledgePageVersionBasisScope.createMany({ data: versions.map(spec => ({
      organizationId: org.id, versionId: spec.versionId!, scopeType: 'user', scopeId: restrictedTo })) })
    return specs
  }

  const ledgerId = await space('Ledger', projectA, a.teamId, ben.id)
  const lockersId = await space('Lockers', projectA, a.teamId, ben.id)
  const sisterId = await space('Sister harbour documents', projectB, b.teamId, dev.id)
  const pamPrivateId = await space('Pam private', projectA, a.teamId, pam.id, 'private')
  const ledger = await seed(ledgerId, projectA, a.teamId, ben.id, specPages(LEDGER_PAGES - 1))
  const sister = await seed(sisterId, projectB, b.teamId, dev.id, specPages(SISTER_PAGES, 7_000))
  const lockers = await seed(lockersId, projectA, a.teamId, ben.id, specPages(LOCKERS_PAGES - 1, 3_000))

  // The page a search finds in the big space: made by the writer, so it is indexed.
  const beacon = await provider.createPage({ organizationId: org.id, projectId: projectA, spaceId: ledgerId,
    title: 'Winter fog signal review', kind: 'document', body: '<p>The fog signal was tested every week.</p>',
    position: 998, createdBy: ben.id, authorId: ben.id, authorType: 'user' })
  await provider.publishPage({ organizationId: org.id, pageId: beacon.id, actorUserId: ben.id,
    expectedVersionId: beacon.latestVersion!.id })
  const redraftedBeacon = await provider.updatePage(beacon.id, { organizationId: org.id,
    body: '<p>The fog signal was tested every week and logged.</p>', versionIntent: 'version',
    authorId: ben.id, authorType: 'user' })
  const beaconVersions = { first: beacon.latestVersion!.id, second: redraftedBeacon!.latestVersion!.id }

  // Published once, then redrafted from the protected roster: Pam may read the
  // published version only.
  const rota = await provider.createPage({ organizationId: org.id, projectId: projectA, spaceId: lockersId,
    title: 'Keeper rota', kind: 'document', body: '<p>Lighthouse keeper rota for the winter.</p>', position: 999,
    createdBy: ben.id, authorId: ben.id, authorType: 'user' })
  await provider.publishPage({ organizationId: org.id, pageId: rota.id, actorUserId: ben.id })
  const redrafted = await provider.updatePage(rota.id, { organizationId: org.id,
    body: '<p>Lighthouse keeper rota drawn from the protected roster.</p>', versionIntent: 'version',
    authorId: ben.id, authorType: 'user' })
  const rotaVersions = { published: rota.latestVersion!.id, draft: redrafted!.latestVersion!.id }
  await prisma.knowledgePageVersionBasisScope.create({ data: { organizationId: org.id,
    versionId: rotaVersions.draft, scopeType: 'project', scopeId: protectedProject } })

  const admission = createUoaHumanAdmission(prisma, { uoaConfigured: false } as never)
  const actors = new Map<Seat, AuthorizedActionContext>()
  for (const [person, userId] of Object.entries({ ben: ben.id, pam: pam.id, owen: owen.id, dev: dev.id })) {
    for (const side of person === 'owen' ? ['a', 'b'] as const : person === 'dev' ? ['b'] as const : ['a'] as const) {
      const selected = side === 'a' ? a : b
      const prepared = await prepareActorHumanAuthority(admission, {
        actionContext: { requestId: randomUUID(), teamId: selected.teamId, agentCredentialId: randomUUID() },
        actor: { actorId: userId, actorType: 'user', roles: [person === 'owen' ? 'owner' : 'member'] },
        tenant: { organizationId: org.id, projectId: side === 'a' ? projectA : projectB, teamId: selected.teamId },
      } as AuthorizedActionContext)
      assert.equal(prepared.decision.status, 'allowed', `${person}:${side}`)
      actors.set(`${person}:${side}` as Seat, prepared.actorContext!)
    }
  }
  const access = createKnowledgeAccess({ prisma, knowledgeProvider: provider } as unknown as
    Parameters<typeof createKnowledgeAccess>[0])
  const knowledge: McpToolContext['knowledge'] = {
    buildDisclosureViewer: access.buildDisclosureViewer, buildViewer: access.buildViewer,
    canReadVersion: access.canReadVersion, filterReadablePages: access.filterReadablePages, provider,
  }
  // A model client that can only answer an embedding: search is hybrid, and its
  // lexical half finds the indexed page whatever vector it is given.
  const modelClient = { embeddingModel: 'doc-list-test-embedding',
    embed: async () => new Array<number>(EMBEDDING_DIMENSIONS).fill(0.01) }
  const contextFor = (seat: Seat, overrides: Partial<McpToolContext> = {}): McpToolContext => ({
    actorContext: actors.get(seat)!,
    checkPolicy: (client, actor, resourceType, action) => checkPolicy(client, actor, resourceType, action),
    cursorSecret: 'mcp-doc-list-cursor-secret',
    encryptionKeyRing: { activeVersion: 'test', keys: { test: 'mcp-doc-list-encryption-root' } },
    getTask: async () => null,
    isProjectAccessibleToActor: async () => true,
    knowledge,
    prisma,
    scopes: ['documents_read'],
    sharedModelClient: modelClient as never,
    spreadsheet: null,
    ...overrides,
  })

  /** The hidden candidates, each behind the page whose place it shares. */
  const addHiddenPages = async () => {
    const twin = (spec: SeededPage): SeededPage => ({ id: randomUUID(), title: `${spec.title} (restricted copy)`,
      kind: 'document', parent: spec.parent, position: spec.position + 1, published: false, versionId: randomUUID() })
    const twinsOf = (specs: SeededPage[]) => specs.map(twin)
    const inLedger = [...twinsOf(ledger), twin({ id: beacon.id, title: beacon.title, kind: 'document', parent: null,
      position: 998, published: false, versionId: beaconVersions.second })]
    const inLockers = twinsOf(lockers)
    const inSister = twinsOf(sister)
    const pamPrivate = specPages(60, 9_000)
    for (const [spaceId, projectId, teamId, author, specs] of [
      [ledgerId, projectA, a.teamId, ben.id, inLedger],
      [lockersId, projectA, a.teamId, ben.id, inLockers],
      [sisterId, projectB, b.teamId, dev.id, inSister],
      [pamPrivateId, projectA, a.teamId, pam.id, pamPrivate],
    ] as const) await seed(spaceId, projectId, teamId, author, specs, pam.id)
    return {
      inLedger: inLedger.map(spec => spec.id), inLockers: inLockers.map(spec => spec.id),
      inSister: inSister.map(spec => spec.id), pamPrivate: pamPrivate.map(spec => spec.id),
    }
  }

  const cleanup = async () => {
    await prisma.organization.delete({ where: { id: org.id } })
    await prisma.user.deleteMany({ where: { id: { in: people.map(user => user.id) } } })
    await prisma.$disconnect()
  }
  return { prisma, provider, org, ben, pam, owen, dev, teamA: a.teamId, teamB: b.teamId, projectA, projectB,
    protectedProject,
    ledger: { spaceId: ledgerId, pages: [...ledger, { id: beacon.id, title: beacon.title, kind: beacon.kind,
      parent: null, position: 998, published: false, versionId: beaconVersions.second }],
      beaconId: beacon.id, beaconVersions },
    lockers: { spaceId: lockersId, pages: [...lockers, { id: rota.id, title: rota.title, kind: rota.kind,
      parent: null, position: 999, published: true, versionId: rotaVersions.published }],
      rotaId: rota.id, rotaVersions },
    sister: { spaceId: sisterId, pages: sister }, pamPrivateId, contextFor, addHiddenPages, cleanup }
}
