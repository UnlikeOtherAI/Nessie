import assert from 'node:assert/strict'
import test from 'node:test'
import { AgentDirectoryRecordSchema } from '../agent-directory.js'
import { NewsAttentionSchema } from '../platform-announcements.js'
import { ProductSurfaceDirectoryEntrySchema } from '../product-surface-directory.js'
import { AgentRecordSchema } from '../team-records.js'

const id = '11111111-1111-4111-8111-111111111111'
const at = '2026-10-16T12:00:00.000Z'

test('the directory keeps identity and placement while rejecting configuration at the wire boundary', () => {
  const record = { id, name: 'Agent', role: 'Research', status: 'idle', visibility: 'team', todosEnabled: true,
    channelIds: [id], createdAt: at, updatedAt: at, lastActivityAt: at, systemManaged: false,
    systemPrompt: 'private prompt'.repeat(10000), toolPolicy: { browser_open: true },
    speakingStyle: 'private style', voiceName: 'Kore', contextStrategy: 'agent_managed',
    defaultRunCreditCap: '10', browserEnabled: true }
  const parsed = AgentDirectoryRecordSchema.parse(record)
  assert.equal(parsed.id, id)
  assert.deepEqual(parsed.channelIds, [id])
  for (const key of ['systemPrompt', 'toolPolicy', 'speakingStyle', 'voiceName',
    'contextStrategy', 'defaultRunCreditCap']) assert.ok(!(key in parsed))
  assert.equal(parsed.browserEnabled, true)
  assert.equal(JSON.stringify(parsed).length,
    JSON.stringify(AgentDirectoryRecordSchema.parse({ ...record, systemPrompt: '' })).length)
})

test('system records explicitly reject operational metadata while ordinary records still require it', () => {
  const identity = { id, name: 'Built-in colleague', role: 'Research', visibility: 'team',
    todosEnabled: false, createdAt: at, channelIds: [id], systemManaged: true }
  const forbidden = { status: 'executing', lastActivityAt: at, updatedAt: at,
    currentRunId: id, currentToolName: 'private operation', currentToolStartedAt: at }
  for (const schema of [AgentRecordSchema, AgentDirectoryRecordSchema]) {
    assert.ok(schema.safeParse(identity).success)
    for (const [key, value] of Object.entries(forbidden)) {
      assert.equal(schema.safeParse({ ...identity, [key]: value }).success, false, key)
    }
    const ordinary = { ...identity, systemManaged: false, status: 'idle', lastActivityAt: at, updatedAt: at }
    assert.ok(schema.safeParse(ordinary).success)
    for (const key of ['status', 'lastActivityAt', 'updatedAt']) {
      const incomplete = { ...ordinary }
      Reflect.deleteProperty(incomplete, key)
      assert.equal(schema.safeParse(incomplete).success, false, key)
    }
  }
})

test('news attention admits only the newest publication and account attention facts', () => {
  const parsed = NewsAttentionSchema.parse({ newest: { id, title: 'News', publicationVersion: 1,
    body: 'private article'.repeat(10000) }, unreadCount: 100, notificationsMuted: false,
  articles: Array(100).fill({ body: 'large body' }) })
  assert.deepEqual(parsed, { newest: { id, title: 'News', publicationVersion: 1 },
    unreadCount: 100, notificationsMuted: false })
})

test('surface discovery cannot carry account metadata, installation secrets or a full manifest', () => {
  const parsed = ProductSurfaceDirectoryEntrySchema.parse({ slug: 'example', name: 'Example', summary: 'Description',
    capabilities: ['chat'],
    accountLink: { status: 'linked', uoaSub: 'forbidden-profile', metadata: { secret: 'not-shell-content' } },
    teamEnablement: { enabled: true, externalTeamId: 'forbidden-hierarchy' },
    mcpInstallation: { lifecycleState: 'active', credentialRef: 'secret' }, surfaces: [],
    manifest: { prompts: ['large instructions'] } })
  assert.deepEqual(parsed, { slug: 'example', name: 'Example', summary: 'Description', capabilities: ['chat'],
    accountLink: { status: 'linked' }, teamEnablement: { enabled: true },
    mcpInstallation: { lifecycleState: 'active' }, surfaces: [] })
})
