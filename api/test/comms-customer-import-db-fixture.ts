import { randomUUID } from 'node:crypto'
import { Readable } from 'node:stream'
import type { TestContext } from 'node:test'
import { PrismaClient } from '@prisma/client'
import * as XLSX from 'xlsx'
import type { CommsCustomerImportCreate, CommsCustomerImportMapping, CommsCustomerSummary } from '@nessie/schemas'
import type { CustomerProvider } from '../src/services/comms/customer-provider.js'
import type { CustomerImportDeps } from '../src/services/comms/customer-import/deps.js'
import { createCustomerImport, previewCustomerImport, mapCustomerImport, confirmCustomerImport } from '../src/services/comms/customer-import/preparation.js'
import { actor as makeActor, mappings, properties, property } from './comms-customer-import-values.js'

export const dbFixture = async (t: TestContext, providerKind: 'deepcrm' | 'hubspot' = 'deepcrm') => {
  const prisma = new PrismaClient()
  const org = await prisma.organization.create({ data: { name: 'Client import fixture', externalOrgId: `org-${randomUUID()}` } })
  t.after(async () => { await prisma.organization.delete({ where: { id: org.id } }); await prisma.$disconnect() })
  const project = await prisma.project.create({ data: { organizationId: org.id, name: 'Client import fixture' } })
  const team = await prisma.team.create({ data: { projectId: project.id, name: 'Import team',
    externalOrgId: org.externalOrgId, externalTeamId: `team-${randomUUID()}` } })
  const authority = await prisma.commsCrmAuthority.create({ data: { organizationId: org.id, teamId: team.id,
    externalOrgId: org.externalOrgId, externalTeamId: team.externalTeamId, provider: providerKind,
    connectionRef: 'fixture-opaque-ref', objectType: 'person', displayNameAttribute: 'name', emailAttribute: 'email' } })
  const actor = makeActor(org.id)
  actor.actionContext.uoaTeamRoles = { [team.externalTeamId!]: 'member' }
  actor.tenant.teamId = team.id as never
  let now = new Date()
  const live = { properties: properties(), schemaHash: 'initial-schema' }
  const writes: Array<{ values: Record<string, unknown>; idempotencyKey: string }> = []
  const definitions: Array<{ key: string; label: string }> = []
  const summary = (id: string): CommsCustomerSummary => ({
    key: { provider: providerKind, orgId: org.externalOrgId!, teamId: team.externalTeamId!, recordId: id },
    displayName: 'Fixture', fetchedAt: now.toISOString(), sourceVersion: '1', emails: [], phones: [] })
  const provider = { list: async () => ({ records: [], nextCursor: null }), get: async (id) => summary(id),
    create: async () => { throw new Error('manual creation must not be called') },
    findByIdentity: async () => [], lifecycleStages: async () => ({ stages: [] }),
    lifecycleSummary: async () => ({ stages: [] }),
    listByLifecycle: async () => ({ records: [], nextCursor: null, total: null }),
    mergeRecords: async () => { throw new Error('merge must not be called') }, unmergeRecords: async () => null,
    import: { properties: async () => structuredClone(live), defineTextProperty: async (input) => {
      definitions.push(input); live.properties.push(property(input.key, { label: input.label })); live.schemaHash = `schema-${definitions.length}`
      return { state: 'done' as const }
    }, createRecord: async (input) => { writes.push(input); return summary(`record-${writes.length}`).key } },
  } as CustomerProvider
  const attachments = new Map<string, Buffer>()
  let sourceReads = 0
  const scopes = [{ scopeType: 'organization', scopeId: org.id }, { scopeType: 'team', scopeId: team.id }, { scopeType: 'project', scopeId: project.id }]
  const deps: CustomerImportDeps = { prisma, encryption: 'client-import-isolated-test-key', now: () => now,
    modelClient: null, providerFor: async () => provider,
    source: { prisma, accessFor: async (current) => ({ prisma, organizationId: org.id, actorType: 'user',
      viewer: { baseEntitled: true, bypass: false, organizationRole: 'member', uoaMembershipVerified: true,
        userId: current.actor.actorId, projectIds: new Set([project.id]), visibleAgentIds: new Set(),
        team: { teamId: team.id, projectIds: new Set([project.id]), agentIds: new Set() } },

      disclosureViewer: { kind: 'user', userId: current.actor.actorId, scopes } }),
    fileService: { openStream: async (id) => {
      sourceReads++
      const bytes = attachments.get(id)
      const attachment = await prisma.attachment.findFirst({ where: { id, organizationId: org.id } })
      return bytes && attachment ? { attachment, stream: Readable.from([bytes]) } : null
    } } },
  }
  const upload = (csv: string): CommsCustomerImportCreate => ({ teamId: team.id, destinationConfirmed: true,
    source: { kind: 'upload', filename: 'clients.csv', contentBase64: Buffer.from(csv).toString('base64') } })
  const prepare = async (csv = 'Name,Email\nAlice,alice@example.test', mapping: CommsCustomerImportMapping[] = mappings) => {
    let batch = await createCustomerImport(deps, actor, upload(csv))
    batch = await previewCustomerImport(deps, actor, batch.id, { sheet: batch.sheets[0]!.name, headerRow: 1 })
    batch = await mapCustomerImport(deps, actor, batch.id, mapping)
    return confirmCustomerImport(deps, actor, batch.id)
  }
  const document = async (native = false, csv = 'Name,Email\nAlice,alice@example.test') => {
    const bytes = native ? XLSX.write(XLSX.read(csv, { type: 'string', raw: true }), { type: 'buffer', bookType: 'xlsx' }) as Buffer : Buffer.from(csv)
    const space = await prisma.knowledgeSpace.create({ data: { name: 'Importer sources', organizationId: org.id,
      projectId: project.id, teamId: team.id, visibility: 'project', createdBy: actor.actor.actorId } })
    const page = await prisma.knowledgePage.create({ data: { spaceId: space.id, organizationId: org.id,
      projectId: project.id, teamId: team.id, title: 'Saved source', kind: native ? 'spreadsheet' : 'file', createdBy: actor.actor.actorId } })
    const attachment = await prisma.attachment.create({ data: { organizationId: org.id, filename: native ? 'saved.xlsx' : 'saved.csv',
      kind: 'file', mime: native ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' : 'text/csv',
      storageKey: `fixture-${randomUUID()}`, sizeBytes: bytes.length } })
    attachments.set(attachment.id, bytes)
    const version = await prisma.knowledgePageVersion.create({ data: { pageId: page.id, versionNumber: 1,
      attachmentId: attachment.id, authorType: 'user', authorId: actor.actor.actorId, createdAt: new Date('2026-09-29T10:00:00Z') } })
    return { page, version, attachment, space }
  }
  return { prisma, org, project, team, authority, actor, deps, provider, live, writes, definitions, upload, prepare,
    summary, document, scopes, sourceReads: () => sourceReads, setNow: (value: Date) => { now = value } }
}

export const errorCode = (code: string) => (error: unknown) =>
  error instanceof Error && 'code' in error && error.code === code
export const gate = () => {
  let resolve!: () => void
  const promise = new Promise<void>((done) => { resolve = done })
  return { promise, resolve }
}
