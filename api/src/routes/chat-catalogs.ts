import { AgentCardKeySchema, AgentCardDiagramSchema, AgentPortraitBlockSchema, PresentedSecretBlockSchema,
  AGENT_CARD_CATALOG_ID, catalogDefinitions, catalogDiscovery, chatCatalogDefinition, chatCatalogPaths } from '@nessie/schemas'
import { zodToJsonSchema } from 'zod-to-json-schema'
import type { FastifyInstance } from 'fastify'
import type { RouteDeps } from './types.js'
import type { ZodTypeAny } from 'zod'

// The presenter emits these existing, viewer-safe payloads verbatim.
function presenterPayload(schema: ZodTypeAny) {
  const json = zodToJsonSchema(schema, { $refStrategy: 'none', target: 'jsonSchema2019-09' })
  delete json.$schema
  return json
}

const text = { type: 'string' }
function component(name: string, properties: Record<string, unknown> = {}, required = Object.keys(properties)) {
  return { type: 'object', properties: { component: { const: name }, ...properties }, required: ['component', ...required] }
}

const components = {
  Markdown: component('Markdown', { markdown: text }),
  Disclosure: component('Disclosure', { summary: text, child: { $ref: 'common_types.json#/$defs/Child' } }),
  AttachmentImage: component('AttachmentImage', {
    attachmentId: { type: 'string', format: 'uuid' }, alt: text, caption: text,
  }, ['attachmentId', 'alt']),
  TeamDiagram: component('TeamDiagram', { diagram: presenterPayload(AgentCardDiagramSchema) }),
  Portrait: component('Portrait', { portrait: presenterPayload(AgentPortraitBlockSchema) }),
  SecureCapture: component('SecureCapture', { field: presenterPayload(PresentedSecretBlockSchema) }),
  ServiceMark: component('ServiceMark'),
  BrowserSignIn: component('BrowserSignIn'),
  SubmissionError: component('SubmissionError'),
  ComputerReview: component('ComputerReview'),
}

const fieldKey = presenterPayload(AgentCardKeySchema)
const fields = (value: object) => ({ type: 'object', propertyNames: fieldKey, additionalProperties: value })
const dataModel = {
  type: 'object', required: ['fields', 'ownAnswers'], additionalProperties: false,
  properties: {
    fields: fields({ anyOf: [text, { type: 'boolean' }, { type: 'array', items: text }] }),
    ownAnswers: fields(text),
  },
}
const actionKeys = {
  respond: fieldKey, quickAnswer: fieldKey, openComputer: { const: 'browser' },
  openHistory: { const: 'status' }, openLink: { type: 'string', pattern: '^(https://|/(?!/))' },
}
const actionEvent = {
  oneOf: Object.entries(actionKeys).map(([name, key]) => ({
    type: 'object', required: ['name', 'context'], additionalProperties: false,
    properties: {
      name: { const: name },
      context: { type: 'object', properties: { key }, required: ['key'], additionalProperties: false },
    },
  })),
}

const agentCardCatalogDefinition = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  $id: 'https://api.nessie.works' + chatCatalogPaths.agentCard,
  protocolVersion: '1.0',
  catalogId: AGENT_CARD_CATALOG_ID,
  title: 'Nessie agent card presenter',
  description: 'Nessie renders this surface from GET /api/v1/agents/agent-cards/{cardId} for the current viewer.',
  instructions: 'Basic controls bind to /fields/{key}. Text, numeric text and dates use strings, checkboxes use '
    + 'booleans, and choice pickers use string arrays. Optional free text binds to /ownAnswers/{key}. '
    + 'SecureCapture delegates entry to the host. Its value is absent from the data model and action context. '
    + 'Button events identify their target in context.key. For respond this is the action key. '
    + 'openComputer uses browser, openHistory uses status, and openLink carries the reviewed destination. '
    + 'ChoicePicker can declare quickAnswer with the field key '
    + 'in @metadata.extensions.nessie_appearance.choice.quickAnswer. The host matches the event to the current '
    + 'enabled control and viewer permissions before dispatch.',
  metadata: { extensions: { nessie_catalogs: catalogDiscovery } },
  components,
  $defs: { ...catalogDefinitions(components), PresenterDataModel: dataModel, PresenterActionEvent: actionEvent },
}

export function registerChatCatalogRoutes(app: FastifyInstance, requireActorContext: RouteDeps['requireActorContext']) {
  for (const [path, catalog] of [
    [chatCatalogPaths.chat, chatCatalogDefinition],
    [chatCatalogPaths.agentCard, agentCardCatalogDefinition],
  ] as const) {
    app.get(path, async (request, reply) => {
      if (!requireActorContext(request, reply)) return reply
      return reply.send(catalog)
    })
  }
}
