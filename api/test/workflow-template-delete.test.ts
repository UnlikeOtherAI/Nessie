import assert from 'node:assert/strict'
import test from 'node:test'
import Fastify from 'fastify'
import { AuthorizedActionContextSchema } from '@nessie/schemas'

import { registerWorkflowTemplateRoutes } from '../src/routes/workflows/templates.js'
import type { RouteDeps } from '../src/routes/types.js'

const ORG_ID = '00000000-0000-4000-8000-000000000301'
const OTHER_ORG_ID = '00000000-0000-4000-8000-000000000302'
const TEAM_ID = '00000000-0000-4000-8000-000000000303'
const USER_ID = '00000000-0000-4000-8000-000000000304'
const TEMPLATE_ID = '00000000-0000-4000-8000-000000000305'
const MISSING_TEMPLATE_ID = '00000000-0000-4000-8000-000000000306'

type TemplateRow = {
  bindingSchema: unknown
  createdAt: Date
  createdByActorId: string
  createdByActorType: string
  description: string | null
  graphJson: unknown
  id: string
  name: string
  organizationId: string
  requiredEnvironmentTemplateIds: unknown
  triggersJson: unknown
  updatedAt: Date
  variableSchema: unknown
  version: number
}

type AuditRow = {
  action: string
  createdAt: Date
  entryHash: string
  metadata: Record<string, unknown> | undefined
  organizationId: string
  resourceId: string | null
  resourceType: string
}

const makeTemplate = (overrides: Partial<TemplateRow> = {}): TemplateRow => {
  const now = new Date('2026-12-20T12:00:00.000Z')
  return {
    bindingSchema: {},
    createdAt: now,
    createdByActorId: USER_ID,
    createdByActorType: 'user',
    description: 'Draft workflow for testing',
    graphJson: { steps: [{ id: 'step-1', title: 'Start', type: 'trigger' }] },
    id: TEMPLATE_ID,
    name: 'Draft Triage',
    organizationId: ORG_ID,
    requiredEnvironmentTemplateIds: [],
    triggersJson: {},
    updatedAt: now,
    variableSchema: {},
    version: 2,
    ...overrides,
  }
}

const createHarness = (options: {
  installationTemplateIds?: string[]
  roles?: string[]
  templates?: TemplateRow[]
} = {}) => {
  const templates = [...(options.templates ?? [makeTemplate()])]
  const installationTemplateIds = [...(options.installationTemplateIds ?? [])]
  const auditEntries: AuditRow[] = []

  const actor = AuthorizedActionContextSchema.parse({
    actionContext: { requestId: 'workflow-template-delete-test' },
    actor: { actorId: USER_ID, actorType: 'user', roles: options.roles ?? ['owner'] },
    tenant: { organizationId: ORG_ID, teamId: TEAM_ID },
  })

  const tx = {
    $executeRaw: async () => 0,
    auditLog: {
      create: async ({ data }: { data: AuditRow }) => {
        auditEntries.push(data)
        return data
      },
      findFirst: async ({ where }: { where: { organizationId: string } }) => {
        const matching = auditEntries.filter((row) => row.organizationId === where.organizationId)
        return matching.at(-1) ?? null
      },
    },
    workflowInstallation: {
      count: async ({ where }: { where: { workflowTemplateId: string } }) =>
        installationTemplateIds.filter((id) => id === where.workflowTemplateId).length,
    },
    workflowTemplate: {
      deleteMany: async ({
        where,
      }: {
        where: {
          id: string
          installations?: { none?: Record<string, never> }
          organizationId: string
        }
      }) => {
        const index = templates.findIndex(
          (row) => row.id === where.id && row.organizationId === where.organizationId,
        )
        if (index === -1) return { count: 0 }
        if (
          where.installations?.none
          && installationTemplateIds.includes(where.id)
        ) {
          return { count: 0 }
        }
        templates.splice(index, 1)
        return { count: 1 }
      },
      findFirst: async ({
        where,
      }: {
        where: { id: string; organizationId: string }
      }) =>
        templates.find(
          (row) => row.id === where.id && row.organizationId === where.organizationId,
        ) ?? null,
    },
  }

  const prisma = {
    ...tx,
    $transaction: async <T>(callback: (client: typeof tx) => Promise<T>): Promise<T> =>
      callback(tx),
  }

  const app = Fastify()
  registerWorkflowTemplateRoutes(app, {
    prisma,
    requireActorContext: () => actor,
  } as unknown as RouteDeps)

  return { app, auditEntries, templates }
}

test('GET /api/v1/workflows/:workflowTemplateId returns the template without writing a mutation audit entry', async (t) => {
  const { app, auditEntries } = createHarness()
  t.after(() => app.close())

  const response = await app.inject({
    method: 'GET',
    url: `/api/v1/workflows/${TEMPLATE_ID}`,
  })

  assert.equal(response.statusCode, 200)
  const payload = response.json() as { data: { id: string; name: string } }
  assert.equal(payload.data.id, TEMPLATE_ID)
  assert.equal(payload.data.name, 'Draft Triage')
  assert.equal(auditEntries.length, 0)
})

test('DELETE /api/v1/workflows/:workflowTemplateId deletes a draft workflow with zero installations and audits deletion', async (t) => {
  const { app, auditEntries, templates } = createHarness()
  t.after(() => app.close())

  const response = await app.inject({
    method: 'DELETE',
    url: `/api/v1/workflows/${TEMPLATE_ID}`,
  })

  assert.equal(response.statusCode, 204)
  assert.equal(templates.length, 0)
  assert.equal(auditEntries.length, 1)
  assert.equal(auditEntries[0]?.action, 'workflow.template.deleted')
  assert.equal(auditEntries[0]?.resourceType, 'workflow_template')
  assert.equal(auditEntries[0]?.resourceId, TEMPLATE_ID)
  assert.deepEqual(auditEntries[0]?.metadata, { name: 'Draft Triage', version: 2 })
})

test('DELETE /api/v1/workflows/:workflowTemplateId returns 409 WORKFLOW_TEMPLATE_IN_USE when installations exist', async (t) => {
  const { app, auditEntries, templates } = createHarness({
    installationTemplateIds: [TEMPLATE_ID],
  })
  t.after(() => app.close())

  const response = await app.inject({
    method: 'DELETE',
    url: `/api/v1/workflows/${TEMPLATE_ID}`,
  })

  assert.equal(response.statusCode, 409)
  const payload = response.json() as { error: { code: string; message: string } }
  assert.equal(payload.error.code, 'WORKFLOW_TEMPLATE_IN_USE')
  assert.equal(templates.length, 1)
  assert.equal(auditEntries.length, 0)
})

test('DELETE /api/v1/workflows/:workflowTemplateId returns 404 when template is missing or in another organization', async (t) => {
  const { app, auditEntries, templates } = createHarness({
    templates: [makeTemplate({ organizationId: OTHER_ORG_ID })],
  })
  t.after(() => app.close())

  for (const id of [TEMPLATE_ID, MISSING_TEMPLATE_ID]) {
    const response = await app.inject({
      method: 'DELETE',
      url: `/api/v1/workflows/${id}`,
    })
    assert.equal(response.statusCode, 404)
    const payload = response.json() as { error: { code: string } }
    assert.equal(payload.error.code, 'WORKFLOW_TEMPLATE_NOT_FOUND')
  }

  assert.equal(templates.length, 1)
  assert.equal(auditEntries.length, 0)
})

test('DELETE /api/v1/workflows/:workflowTemplateId rejects non-admin members with 403', async (t) => {
  const { app, auditEntries, templates } = createHarness({ roles: ['member'] })
  t.after(() => app.close())

  const response = await app.inject({
    method: 'DELETE',
    url: `/api/v1/workflows/${TEMPLATE_ID}`,
  })

  assert.equal(response.statusCode, 403)
  assert.equal(templates.length, 1)
  assert.equal(auditEntries.length, 0)
})
