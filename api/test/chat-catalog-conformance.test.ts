import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import Ajv2020 from 'ajv/dist/2020.js'
import addFormats from 'ajv-formats'
import Fastify from 'fastify'
import { createChatSurface, readBasicChatSurface, type AuthorizedActionContext } from '@nessie/schemas'
import { registerChatCatalogRoutes } from '../src/routes/chat-catalogs.js'
import { make, frame, blocks } from '../../admin/test/fixtures/agent-card-presenter.ts'
import { cardActionEvent } from '../../admin/src/components/features/channels/agent-card-events.ts'
import { integrationResultSurface } from '../../admin/src/components/features/channels/integration-result-surface.ts'

function upstream(filename: string) {
  return JSON.parse(readFileSync(new URL('./fixtures/a2ui-v1/' + filename, import.meta.url), 'utf8'))
}
const basic = upstream('catalog.json')
const common = upstream('common_types.json')
const envelope = upstream('agent_to_renderer.json')
const definition = upstream('catalog_definition.json')
const event = upstream('renderer_to_agent.json')

type Catalog = { $id: string; catalogId: string }
function validator(catalogs: Catalog[], defaultId: string) {
  const ajv = new Ajv2020.default({ strict: false, inlineRefs: false })
  addFormats.default(ajv)
  ajv.addSchema([common, definition, envelope, event, ...catalogs])
  for (const alias of new Set(catalogs.map(c => new URL('common_types.json', c.$id).href))) {
    if (alias !== common.$id) ajv.addSchema(common, alias)
  }
  // Upstream leaves catalog.json as the renderer-supplied registry. Dispatch its
  // component union by the envelope's default catalog and per-node overrides.
  ajv.addSchema({
    $id: new URL('catalog.json', envelope.$id).href,
    $defs: {
      anyComponent: { oneOf: catalogs.map(c => ({
        $ref: c.$id + '#/$defs/anyComponent',
        properties: { '@catalogId': { const: c.catalogId } },
        required: c.catalogId === defaultId ? [] : ['@catalogId'],
      })) },
      anyFunction: { $ref: basic.$id + '#/$defs/anyFunction' },
    },
  })
  return ajv
}

type Surface = { createSurface: { components: { id: string }[] } }
function verifySurface(ajv: ReturnType<typeof validator>, wire: Surface) {
  const data = JSON.parse(JSON.stringify(wire))
  assert.ok(ajv.validate(envelope.$id, data), ajv.errorsText(undefined, { separator: '\n' }))
  // ComponentId is a plain string in common_types.json. The normative naming
  // rule (UAX #31) and graph connectivity need separate checks.
  const nodes = new Map(wire.createSurface.components.map(n => [n.id, n]))
  assert.equal(nodes.size, wire.createSurface.components.length)
  const reached = new Set<string>()
  function visit(id: string) {
    assert.match(id, /^[\p{XID_Start}_][\p{XID_Continue}]*$/u)
    const node = nodes.get(id)
    assert.ok(node && !reached.has(id), id)
    reached.add(id)
    if ('child' in node && typeof node.child === 'string') visit(node.child)
    if ('children' in node && Array.isArray(node.children)) node.children.forEach(visit)
  }
  visit('root')
  assert.equal(reached.size, nodes.size)
}

test('discover both published catalogs and validate real chat, presenter, action and Basic messages offline', async t => {
  const app = Fastify()
  t.after(() => app.close())
  registerChatCatalogRoutes(app, (request, reply) => {
    if (request.headers.authorization === 'fixture') return {} as AuthorizedActionContext
    reply.code(401).send()
    return null
  })
  const read = async (url: string) => {
    assert.equal((await app.inject({ url })).statusCode, 401)
    const response = await app.inject({ url, headers: { authorization: 'fixture' } })
    assert.equal(response.statusCode, 200)
    return response.json()
  }
  const messageId = '24ba74b6-104b-4a8e-a74b-b5739e64e3c5'
  const chat = createChatSurface(messageId, { agentCard: { cardId: messageId, schemaVersion: 1 },
    runStop: { runId: messageId } }, 'thread')!
  const status = { label: 'Open', tone: 'accent' as const, historyLabel: 'Posting run' }
  const graph = make({ blocks: blocks.map(block => block.type === 'choice' ? { ...block, mode: 'single' } : block),
    ownAnswers: {}, quickChoiceKey: 'days' }, { ...frame, status, buttons: [...frame.buttons,
    { command: 'openComputer', key: 'browser', label: 'Open computer', disabled: false, style: 'secondary' },
  ] })
  const chatCatalog = await read('/api/v1/agents/agent-cards/catalog')
  const discovery = chatCatalog.metadata.extensions.nessie_catalogs
  assert.equal(discovery[chat.createSurface.catalogId], '/api/v1/agents/agent-cards/catalog')
  const presenter = await read(discovery[graph.surface.createSurface.catalogId])
  assert.equal(presenter.catalogId, graph.surface.createSurface.catalogId)
  for (const catalog of [chatCatalog, presenter]) {
    const ajv = validator([catalog, basic], catalog.catalogId)
    assert.ok(ajv.validate(definition.$id, catalog), ajv.errorsText())
    assert.equal(catalog.$schema, basic.$schema)
    assert.equal(catalog.protocolVersion, '1.0')
    assert.deepEqual(catalog.$defs.anyComponent.discriminator, { propertyName: 'component' })
    for (const name of Object.keys(catalog.components)) {
      assert.match(name, /^[\p{XID_Start}_][\p{XID_Continue}]*$/u)
      assert.equal(catalog.components[name].properties.component.const, name)
      assert.ok(catalog.components[name].required.includes('component'))
      assert.ok(catalog.$defs.anyComponent.oneOf.some((entry: { $ref: string }) => entry.$ref === '#/components/' + name))
    }
    if (catalog === chatCatalog) {
      verifySurface(ajv, chat)
      const broken = structuredClone(chat)
      Object.assign(broken.createSurface.components[1]!, { source: { '@path': '/other' } })
      assert.equal(ajv.validate(envelope.$id, broken), false)
      continue
    }
    verifySurface(ajv, graph.surface)
    assert.ok(ajv.validate(presenter.$id + '#/$defs/PresenterDataModel', graph.surface.createSurface.dataModel))
    for (const node of graph.nodes.values()) {
      const action = cardActionEvent(graph, node)
      if (!action) continue
      assert.ok(ajv.validate(event.$id, action), ajv.errorsText())
      const { name, context } = action.action
      assert.ok(ajv.validate(presenter.$id + '#/$defs/PresenterActionEvent', { name, context }), ajv.errorsText())
      assert.equal(ajv.validate(presenter.$id + '#/$defs/PresenterActionEvent',
        { name, context: { ...context, token: 'invalid' } }), false)
    }
    const kinds = ['text', 'textarea', 'number', 'date', 'checkbox'] as const
    const fields = make({ blocks: kinds.map(input => ({
      type: 'input' as const, input, key: input, label: input,
    })) })
    verifySurface(ajv, fields.surface)
    verifySurface(ajv, make({ settled: true }, frame).surface)
    const malformed: typeof graph.surface = JSON.parse(JSON.stringify(graph.surface))
    const secret = malformed.createSurface.components.find(node => node.component === 'SecureCapture')
    assert.ok(secret?.component === 'SecureCapture')
    Object.assign(secret.field, { value: 'invalid' })
    assert.equal(ajv.validate(envelope.$id, malformed), false)
    Object.assign(secret, { field: { type: 'secret' } })
    assert.equal(ajv.validate(envelope.$id, malformed), false)
  }

  const basicValidator = validator([basic], basic.catalogId)
  const imported = readBasicChatSurface({ version: '1.0', createSurface: {
    catalogId: basic.catalogId, surfaceId: 'external', dataModel: { title: 'Result' },
    components: [{ id: 'root', component: 'Row', children: ['heading', 'rule'] },
      { id: 'heading', component: 'Text', text: { '@path': '/title' } }, { id: 'rule', component: 'Divider' }],
  } })
  assert.ok(imported)
  verifySurface(basicValidator, imported)
  const local = integrationResultSurface({ kind: 'project_board', title: 'Board', status: 'completed', actions: [
    { label: 'Channel', href: '/channels/board', type: 'link' },
    { label: 'Report', href: 'https://example.com/report', type: 'link' },
  ] }, 'board', 'Nessie', 'Completed')
  verifySurface(basicValidator, local)
  assert.equal(readBasicChatSurface(local), undefined)
})
