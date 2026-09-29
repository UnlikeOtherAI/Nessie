import assert from 'node:assert/strict'
import test from 'node:test'

import type { McpClientManager, McpToolDescriptor } from '@nessie/mcp-client'
import { DEEP_CRM_GUIDE_TEXT_MAX_BYTES } from '@nessie/schemas'

import { DeepCrmProjectionError } from '../src/deepcrm-projection.js'
import {
  readDeepCrmTools,
  rewriteDeepCrmToolNames,
  truncateGuideText,
} from '../src/deepcrm-sync-read.js'

/**
 * The one reading of DeepCRM's list and guides the API's sync and the
 * worker's sweep share (tool-sync.md → "When Nessie picks up a change";
 * identity-and-forwarding.md → "Guides"), over a stand-in manager.
 */

const tool = (name: string): McpToolDescriptor => ({
  name,
  description: name,
  inputSchema: { type: 'object' },
  meta: { 'live.deepcrm/group': { id: 'records', label: 'Records', order: 2 }, 'live.deepcrm/access': 'standard' },
})

const fakeManager = (script: { tools?: McpToolDescriptor[]; etag?: string | null; failResource?: string }) => {
  const log: string[] = []
  const manager = {
    listToolsWithMeta: async (_id: string, options: { timeoutMs: number }) => {
      log.push(`tools/list ${options.timeoutMs}`)
      return {
        tools: script.tools ?? [tool('crm_record_get')],
        meta: script.etag === null ? {} : { 'live.deepcrm/etag': script.etag ?? 'build-7' },
      }
    },
    readResource: async (_id: string, uri: string, options: { timeoutMs: number }) => {
      log.push(`resources/read ${uri} ${options.timeoutMs}`)
      if (uri === script.failResource) throw new Error('gone')
      return { contents: [{ uri, text: `help for ${uri}` }], meta: { 'live.deepcrm/etag': 'build-7' } }
    },
    listPrompts: async () => {
      log.push('prompts/list')
      return [{ name: 'crm/qualify-lead', title: 'Qualify a lead', arguments: [{ name: 'record_id' }] }]
    },
    getPrompt: async (_id: string, name: string, args: Record<string, string>) => {
      log.push(`prompts/get ${name} ${JSON.stringify(args)}`)
      return { messages: [{ role: 'user', content: { type: 'text', text: `Qualify ${args.record_id} with crm_record_get.` } }] }
    },
  }
  return { log, manager: manager as unknown as McpClientManager }
}

const options = { listTimeoutMs: 20_000, guideTimeoutMs: 5_000 }

test('a moved etag reads the list and every guide, playbooks named as mcp_crm_ tools', async () => {
  const { log, manager } = fakeManager({})
  const read = await readDeepCrmTools(manager, 'connection', { ...options, knownEtag: 'build-6' })
  assert.equal(read.unchanged, false)
  if (read.unchanged) return
  assert.equal(read.toolListEtag, 'build-7')
  assert.deepEqual(read.guides.map((guide) => guide.id),
    ['filtering', 'limits', 'templates', 'playbook-qualify-lead'])
  const playbook = read.guides.find((guide) => guide.id === 'playbook-qualify-lead')
  assert.equal(playbook?.title, 'Qualify a lead')
  assert.equal(playbook?.text, 'Qualify <record_id> with mcp_crm_record_get.')
  assert.equal(log[0], 'tools/list 20000')
  assert.ok(log.includes('resources/read crm://help/filtering 5000'), 'guides are read on their own timeout')
})

test('an unchanged etag reads nothing else', async () => {
  const { log, manager } = fakeManager({})
  assert.deepEqual(await readDeepCrmTools(manager, 'connection', { ...options, knownEtag: 'build-7' }),
    { unchanged: true, toolListEtag: 'build-7' })
  assert.deepEqual(log, ['tools/list 20000'])
})

test('a list without an etag is always read in full, and a guide that fails is left out', async () => {
  const { manager } = fakeManager({ etag: null, failResource: 'crm://help/limits' })
  const read = await readDeepCrmTools(manager, 'connection', { ...options, knownEtag: null })
  assert.equal(read.unchanged, false)
  if (read.unchanged) return
  assert.equal(read.toolListEtag, null)
  assert.deepEqual(read.guides.map((guide) => guide.id), ['filtering', 'templates', 'playbook-qualify-lead'])
})

test('a list that would not project is refused before any guide is read', async () => {
  const { log, manager } = fakeManager({ tools: [] })
  await assert.rejects(readDeepCrmTools(manager, 'connection', options),
    (error: unknown) => error instanceof DeepCrmProjectionError && error.code === 'DEEP_CRM_TOOL_LIST_MALFORMED')
  assert.deepEqual(log, ['tools/list 20000'])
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
