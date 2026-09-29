import assert from 'node:assert/strict'
import test from 'node:test'

import { McpAuthError, McpTransportError, type McpClientManager, type McpToolDescriptor } from '@nessie/mcp-client'
import { DEEP_CRM_GUIDE_TEXT_MAX_BYTES } from '@nessie/schemas'
import { UoaDelegatedIdentityError, type DeepCrmMcpIdentityService } from '@nessie/runtime'

import {
  DeepCrmSyncFailure,
  probeDeepCrmTeam,
  rewriteDeepCrmToolNames,
  truncateGuideText,
  type DeepCrmProbeInput,
} from '../src/services/deepcrm-sync.js'

/**
 * The probe that reads DeepCRM's list and guides as one person
 * (tool-sync.md → "When Nessie picks up a change"; identity-and-forwarding.md
 * → "Guides"), over a stand-in manager: DeepCRM itself is never reached.
 */

const MCP_URL = 'https://8.8.8.8/mcp'

const tool = (name: string): McpToolDescriptor => ({
  name,
  description: name,
  inputSchema: { type: 'object' },
  meta: { 'live.deepcrm/group': { id: 'records', label: 'Records', order: 2 }, 'live.deepcrm/access': 'standard' },
})

type Script = {
  tools?: McpToolDescriptor[]
  etag?: string
  failList?: Error
  failResource?: string
}

const fakeManager = (script: Script) => {
  const log: string[] = []
  let spec: unknown = null
  const manager = {
    open: async (value: unknown) => { spec = value; return 'connection' },
    listToolsWithMeta: async () => {
      log.push('tools/list')
      if (script.failList) throw script.failList
      return { tools: script.tools ?? [tool('crm_record_get')], meta: { 'live.deepcrm/etag': script.etag ?? 'build-7' } }
    },
    readResource: async (_id: string, uri: string) => {
      log.push(`resources/read ${uri}`)
      if (uri === script.failResource) throw new McpTransportError('gone')
      return { contents: [{ uri, text: `{"help":"${uri}"}` }] }
    },
    listPrompts: async () => {
      log.push('prompts/list')
      return [{ name: 'crm/qualify-lead', description: 'Qualify one lead.', arguments: [{ name: 'record_id' }] }]
    },
    getPrompt: async (_id: string, name: string, args: Record<string, string>) => {
      log.push(`prompts/get ${name} ${JSON.stringify(args)}`)
      return {
        messages: [{
          role: 'user',
          content: { type: 'text', text: `Qualify ${args.record_id}. Use crm_record_get, then see crm://templates.` },
        }],
      }
    },
    close: async () => undefined,
    closeAll: async () => undefined,
  }
  return {
    log,
    spec: () => spec,
    factory: () => manager as unknown as McpClientManager,
  }
}

const identity = (
  listCallHeaders: DeepCrmMcpIdentityService['listCallHeaders'] = async () => ({ 'X-Nessie-Context': 'ctx' }),
): DeepCrmMcpIdentityService & { asked: unknown[] } => {
  const asked: unknown[] = []
  return {
    asked,
    appCredentialHeaders: () => ({ Authorization: 'Bearer dck_test' }),
    humanToolCallHeaders: async () => { throw new Error('a sync never calls a tool') },
    agentToolCallHeaders: async () => { throw new Error('a sync never calls a tool') },
    listCallHeaders: async (call) => {
      asked.push(call)
      return listCallHeaders(call)
    },
  }
}

const input = (
  service: DeepCrmMcpIdentityService | null,
  manager: ReturnType<typeof fakeManager>,
  extra: Partial<DeepCrmProbeInput> = {},
): DeepCrmProbeInput => ({
  connection: { mcpUrl: MCP_URL, identity: service },
  person: { subject: 'uoa-olga', tokenVersion: 3 },
  team: { externalOrgId: 'uoa-org', externalTeamId: 'uoa-team' },
  requestId: 'request-1',
  managerFactory: manager.factory,
  ...extra,
})

const refusedAs = (reason: DeepCrmSyncFailure['reason']) => (error: unknown) =>
  error instanceof DeepCrmSyncFailure && error.reason === reason

test('a fresh list: tools, the etag, and the guides, read as the person with a listing context', async () => {
  const manager = fakeManager({})
  const service = identity()
  const probe = await probeDeepCrmTeam(input(service, manager))
  assert.equal(probe.unchanged, false)
  if (probe.unchanged) return
  assert.equal(probe.toolListEtag, 'build-7')
  assert.deepEqual(probe.descriptors.map((descriptor) => descriptor.name), ['crm_record_get'])
  assert.deepEqual(service.asked, [{
    identity: { subject: 'uoa-olga', tokenVersion: 3 },
    team: { externalOrgId: 'uoa-org', externalTeamId: 'uoa-team' },
    audience: MCP_URL,
    requestId: 'request-1',
    actor: 'human',
  }])
  const spec = manager.spec() as { headers?: Record<string, string>; statelessMcp?: boolean }
  assert.equal(spec.headers?.Authorization, 'Bearer dck_test')
  assert.equal(spec.headers?.['X-Nessie-Context'], 'ctx')
  assert.equal(spec.statelessMcp, true, 'every transport Nessie builds to DeepCRM is stateless')
  assert.deepEqual(probe.guides.map((guide) => guide.id), ['filtering', 'limits', 'templates', 'playbook-qualify-lead'])
  const playbook = probe.guides.find((guide) => guide.id === 'playbook-qualify-lead')
  assert.equal(playbook?.text,
    'Qualify one lead.\n\nQualify <record_id>. Use mcp_crm_record_get, then see crm://templates.')
})

test('the etag the projection has: one tools/list, no guides', async () => {
  const manager = fakeManager({ etag: 'build-7' })
  const probe = await probeDeepCrmTeam(input(identity(), manager, { knownEtag: 'build-7' }))
  assert.deepEqual(probe, { unchanged: true, toolListEtag: 'build-7' })
  assert.deepEqual(manager.log, ['tools/list'])
})

test('a guide DeepCRM could not serve is left out, never fails the sync', async () => {
  const manager = fakeManager({ failResource: 'crm://help/limits' })
  const probe = await probeDeepCrmTeam(input(identity(), manager))
  assert.ok(!probe.unchanged)
  assert.equal(probe.guides.some((guide) => guide.id === 'limits'), false)
  assert.equal(probe.guides.length, 3)
})

test('each failure names its remedy', async () => {
  await assert.rejects(probeDeepCrmTeam(input(null, fakeManager({}))), refusedAs('not_configured'))
  await assert.rejects(probeDeepCrmTeam(input(identity(), fakeManager({ tools: [] }))), refusedAs('malformed_list'))
  await assert.rejects(probeDeepCrmTeam(input(identity(), fakeManager({ failList: new McpTransportError('down') }))),
    refusedAs('deepcrm_unreachable'))
  const originalError = console.error
  console.error = () => undefined
  try {
    await assert.rejects(probeDeepCrmTeam(input(identity(), fakeManager({ failList: new McpAuthError('401') }))),
      refusedAs('deployment_fault'))
    const refusing = (kind: 'refused' | 'unreachable', code: string | null) => identity(async () => {
      throw new UoaDelegatedIdentityError('UOA_TOKEN_EXCHANGE_FAILED', 'refused',
        kind === 'refused' ? { kind, status: 403, code } : { kind })
    })
    await assert.rejects(probeDeepCrmTeam(input(refusing('refused', 'TOKEN_EXCHANGE_SUBJECT_FORBIDDEN'), fakeManager({}))),
      refusedAs('sign_in_required'))
    await assert.rejects(probeDeepCrmTeam(input(refusing('refused', null), fakeManager({}))),
      refusedAs('deployment_fault'))
    await assert.rejects(probeDeepCrmTeam(input(refusing('unreachable', null), fakeManager({}))),
      refusedAs('deepcrm_unreachable'))
  } finally {
    console.error = originalError
  }
})

test('guide text is capped on a character boundary, and only crm_ tool names are rewritten', () => {
  const long = 'ž'.repeat(DEEP_CRM_GUIDE_TEXT_MAX_BYTES)
  const cut = truncateGuideText(long)
  assert.ok(new TextEncoder().encode(cut).length <= DEEP_CRM_GUIDE_TEXT_MAX_BYTES)
  assert.ok(cut.endsWith('longer than Nessie keeps.]'))
  assert.equal(truncateGuideText('short'), 'short')
  assert.equal(rewriteDeepCrmToolNames('crm_search, mcp_crm_search, crm://help/limits, xcrm_no'),
    'mcp_crm_search, mcp_crm_search, crm://help/limits, xcrm_no')
})
