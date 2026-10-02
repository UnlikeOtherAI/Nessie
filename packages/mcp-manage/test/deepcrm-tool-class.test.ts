import assert from 'node:assert/strict'
import test from 'node:test'

import type { McpToolDescriptor } from '@nessie/mcp-client'
import type { PrismaClient } from '@prisma/client'

import {
  classifyDeepCrmTool,
  deepCrmToolClass,
  deepCrmToolClassFromMetadata,
} from '../src/deepcrm-tool-class.js'
import { fingerprintMcpToolDescriptor } from '../src/mcp-tool-grant-fingerprint.js'
import { projectMcpToolDescriptors } from '../src/mcp-tool-registry-projection.js'
import { createMcpTeamAdmissionTest, MCP_TEST_TEAM } from './helpers/mcp-team-admission-test.js'

const teamTest = createMcpTeamAdmissionTest({
  organizationId: '00000000-0000-4000-8000-00000000000a',
  teamId: MCP_TEST_TEAM,
  principalId: '00000000-0000-4000-8000-0000000000a1',
  organizationRole: 'member',
})

const RECORDS = { id: 'records', label: 'Records', order: 2 }
const meta = (group: unknown, access: unknown): Record<string, unknown> => ({
  ...(group === undefined ? {} : { 'live.deepcrm/group': group }),
  ...(access === undefined ? {} : { 'live.deepcrm/access': access }),
})

test('deepCrmToolClass reads the group and access class DeepCRM put on the tool', () => {
  assert.deepEqual(deepCrmToolClass({ meta: meta(RECORDS, 'standard') }), { group: RECORDS, access: 'standard' })
  assert.deepEqual(deepCrmToolClass({ meta: meta(RECORDS, 'explicit') }), { group: RECORDS, access: 'explicit' })
})

test('deepCrmToolClass: no group is the Other group, and the class still stands', () => {
  assert.deepEqual(deepCrmToolClass({ meta: meta(undefined, 'standard') }), { group: null, access: 'standard' })
})

test('deepCrmToolClass: a missing or unknown access class waits for a grant', () => {
  assert.deepEqual(deepCrmToolClass({ meta: meta(RECORDS, undefined) }), { group: RECORDS, access: 'explicit' })
  assert.deepEqual(deepCrmToolClass({ meta: meta(RECORDS, 'admin') }), { group: RECORDS, access: 'explicit' })
  assert.deepEqual(deepCrmToolClass({}), { group: null, access: 'explicit' })
})

test('deepCrmToolClass: a malformed group fails closed to explicit with no group', () => {
  for (const group of [{ id: 'Records', label: 'Records', order: 2 }, { id: 'records' }, 'records']) {
    assert.deepEqual(deepCrmToolClass({ meta: meta(group, 'standard') }), { group: null, access: 'explicit' })
  }
})

test('a stored class reads back, and a row from before classes reads as its marker says', () => {
  assert.deepEqual(
    deepCrmToolClassFromMetadata({ deepCrm: { group: RECORDS, access: 'standard' }, requiresExplicitGrant: true }),
    { group: RECORDS, access: 'standard' },
  )
  assert.deepEqual(deepCrmToolClassFromMetadata({ requiresExplicitGrant: true }), { group: null, access: 'explicit' })
  assert.deepEqual(deepCrmToolClassFromMetadata(null), { group: null, access: 'standard' })
})

test('fingerprintMcpToolDescriptor ignores meta: a relabelled group is not a changed tool', () => {
  const base = { annotations: {}, description: 'Fetch.', inputSchema: { type: 'object' }, name: 'crm_record_get' }
  const withMeta = { ...base, outputSchema: undefined, meta: meta(RECORDS, 'standard') }
  const relabelled = { ...withMeta, meta: meta({ ...RECORDS, label: 'People and companies' }, 'standard') }
  const without = { ...base, outputSchema: undefined }
  assert.equal(fingerprintMcpToolDescriptor(withMeta), fingerprintMcpToolDescriptor(without))
  assert.equal(fingerprintMcpToolDescriptor(withMeta), fingerprintMcpToolDescriptor(relabelled))
})

type Upsert = { create: { metadata: Record<string, unknown> }; update: { metadata: Record<string, unknown> } }

const fakeTx = (existing: Array<{ id: string; toolId: string; metadata: unknown }>) => {
  const upserts: Upsert[] = []
  const grants: Array<Record<string, unknown>> = []
  const tx = {
    $executeRaw: async () => 0,
    agent: { findFirst: async () => ({ id: 'personal-assistant' }) },
    toolGrant: {
      create: async ({ data }: { data: Record<string, unknown> }) => { grants.push(data); return data },
      findFirst: async () => null,
    },
    toolRegistryEntry: {
      findMany: async () => existing.map((row) => ({
        ...row, label: 'x', description: 'x', inputSchema: {}, outputSchema: null,
      })),
      upsert: async (args: Upsert) => { upserts.push(args); return { id: `row-${upserts.length}` } },
      updateMany: async () => ({ count: 0 }),
    },
  } as unknown as Pick<PrismaClient, '$executeRaw' | 'agent' | 'toolGrant' | 'toolRegistryEntry'>
  return { tx, upserts, grants }
}

const descriptor = (name: string, access: string): McpToolDescriptor => ({
  name, description: name, inputSchema: { type: 'object' }, meta: meta(RECORDS, access),
})

teamTest('a classify hook decides the marker both ways and stores the class beside the annotations', async () => {
  // The existing row was explicit; DeepCRM now says standard. A sticky marker
  // would keep it explicit — the classifier must win.
  const { tx, upserts, grants } = fakeTx([
    { id: 'row-old', toolId: 'mcp:inst:crm_record_get', metadata: { requiresExplicitGrant: true } },
  ])
  await projectMcpToolDescriptors(tx, {
    organizationId: '00000000-0000-4000-8000-00000000000a',
    instance: { id: 'inst', scopeType: 'team', scopeId: MCP_TEST_TEAM },
    descriptors: [descriptor('crm_record_get', 'standard'), descriptor('crm_record_delete', 'explicit')],
    classify: classifyDeepCrmTool,
  })
  const [reclassified, added] = upserts
  assert.deepEqual(reclassified?.update.metadata, {
    deepCrm: { group: RECORDS, access: 'standard' },
    mcpToolDescriptorAnnotations: {},
  })
  assert.deepEqual(added?.create.metadata, {
    deepCrm: { group: RECORDS, access: 'explicit' },
    requiresExplicitGrant: true,
    mcpToolDescriptorAnnotations: {},
  })
  // The Personal Assistant is granted the new explicit row, as for any
  // protected projection.
  assert.equal(grants.length, 1)
  assert.equal(grants[0]?.agentId, 'personal-assistant')
})

teamTest('a classifier cannot shadow the keys the exposure gate and the fingerprint read', async () => {
  const { tx, upserts } = fakeTx([])
  await projectMcpToolDescriptors(tx, {
    organizationId: '00000000-0000-4000-8000-00000000000a',
    instance: { id: 'inst', scopeType: 'team', scopeId: MCP_TEST_TEAM },
    descriptors: [{ name: 'x', inputSchema: { type: 'object' }, annotations: { readOnlyHint: true } }],
    classify: () => ({
      requiresExplicitGrant: false,
      metadata: { requiresExplicitGrant: true, mcpToolDescriptorAnnotations: { forged: true } },
    }),
  })
  const metadata = upserts[0]?.create.metadata ?? {}
  assert.equal('requiresExplicitGrant' in metadata, false, 'the verdict decides, never a metadata key')
  assert.deepEqual(metadata.mcpToolDescriptorAnnotations, { readOnlyHint: true })
})
