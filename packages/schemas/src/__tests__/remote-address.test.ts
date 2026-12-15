import assert from 'node:assert/strict'
import test from 'node:test'

import { fillAddressTemplate, parseConnectionFieldValues, type ConnectionField } from '../index.js'
import { McpRemoteAddressConfigSchema, remoteAddressTemplateIssue } from '../remote-address.js'

/**
 * The six services whose MCP server lives at each customer's own address, as
 * the owned catalogue is expected to publish them, and the shapes the
 * contract refuses (docs/standards/mcp-connectors.md → "Remotes at the
 * customer's own address").
 */

const f = (key: string, kind: ConnectionField['kind'], pattern: string, example: string): ConnectionField =>
  ({ key, kind, pattern, example, required: true })
const name = '^[A-Za-z0-9_][A-Za-z0-9_.$-]{0,254}$'

const SERVICES: Record<string, { template: string; fields: ConnectionField[]; filled: string }> = {
  servicenow: {
    template: 'https://{instance}.service-now.com/sncapps/mcp-server/mcp/{serverName}',
    fields: [f('instance', 'subdomain', '^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$', 'acme'),
      f('serverName', 'server_name', name, 'now-assist-mcp')],
    filled: 'https://acme.service-now.com/sncapps/mcp-server/mcp/now-assist-mcp',
  },
  dataverse: {
    template: 'https://{environmentHost}/api/mcp',
    fields: [f('environmentHost', 'host', '^[a-z0-9-]+\\.crm[0-9]*\\.dynamics\\.com$', 'contoso.crm4.dynamics.com')],
    filled: 'https://contoso.crm4.dynamics.com/api/mcp',
  },
  snowflake: {
    template: 'https://{accountHost}/api/v2/databases/{database}/schemas/{schema}/mcp-servers/{serverName}',
    fields: [f('accountHost', 'host', '^[a-z0-9-]+(\\.[a-z0-9-]+)*\\.snowflakecomputing\\.com$',
      'myorg-myaccount.snowflakecomputing.com'), f('database', 'database_name', name, 'ANALYTICS'),
    f('schema', 'schema_name', name, 'PUBLIC'), f('serverName', 'server_name', name, 'sales_mcp')],
    filled: 'https://myorg-myaccount.snowflakecomputing.com/api/v2/databases/ANALYTICS/schemas/PUBLIC/mcp-servers/sales_mcp',
  },
  databricks: {
    template: 'https://{workspaceHost}/ai-gateway/mcp-services/{serviceName}',
    fields: [f('workspaceHost', 'host', '^[a-z0-9-]+(\\.[a-z0-9-]+)*\\.(cloud\\.databricks\\.com|azuredatabricks\\.net)$',
      'dbc-1234abcd-5678.cloud.databricks.com'), f('serviceName', 'server_name', name, 'genie-one')],
    filled: 'https://dbc-1234abcd-5678.cloud.databricks.com/ai-gateway/mcp-services/genie-one',
  },
  n8n: {
    template: 'https://{instanceHost}/mcp-server/http',
    fields: [f('instanceHost', 'host', '^.+$', 'automation.example.com')],
    filled: 'https://automation.example.com/mcp-server/http',
  },
  zoho: {
    template: '{serverAddress}',
    fields: [f('serverAddress', 'mcp_url', '^https://.+$', 'https://acme-12345.zohomcp.com/mcp/message')],
    filled: 'https://acme-12345.zohomcp.com/mcp/message',
  },
}

test('each of the six services fits the contract and fills from its example', () => {
  for (const [service, { template, fields, filled }] of Object.entries(SERVICES)) {
    assert.equal(remoteAddressTemplateIssue(template, fields), null, service)
    assert.equal(McpRemoteAddressConfigSchema.safeParse({ transport: 'http', addressTemplate: template,
      connectionFields: fields }).success, true, service)
    const examples = Object.fromEntries(fields.map((each) => [each.key, each.example]))
    const values = parseConnectionFieldValues(fields, examples)
    assert.equal(values.success && fillAddressTemplate(template, fields, values.values), filled, service)
  }
})

test('a pattern keeps a host on the vendor domain it names', () => {
  const { fields } = SERVICES.dataverse!
  for (const environmentHost of ['contoso.crm4.dynamics.com.evil.example', 'evil.example', 'contoso.dynamics.com.evil']) {
    assert.equal(parseConnectionFieldValues(fields, { environmentHost }).success, false, environmentHost)
  }
})

test('a name is one path segment and an MCP address is one whole address', () => {
  const { fields: snowflake } = SERVICES.snowflake!
  const base = { accountHost: 'a.snowflakecomputing.com', database: 'DB', schema: 'PUBLIC', serverName: 'x' }
  for (const database of ['a/b', '..', '.x', '%2F', 'a b', 'a?b', 'a#b']) {
    assert.equal(parseConnectionFieldValues(snowflake, { ...base, database }).success, false, database)
  }
  const { fields: zoho, template } = SERVICES.zoho!
  for (const serverAddress of ['http://x.example/mcp', 'https://user:pw@x.example/mcp', 'https://x.example/mcp?k=1',
    'https://x.example/mcp#frag', 'x.example/mcp']) {
    assert.equal(parseConnectionFieldValues(zoho, { serverAddress }).success, false, serverAddress)
  }
  const parsed = parseConnectionFieldValues(zoho, { serverAddress: 'https://X.Example/mcp' })
  assert.equal(parsed.success && fillAddressTemplate(template, zoho, parsed.values), 'https://x.example/mcp')
})

test('templates that leave a field unused, a placeholder unfilled or the domain open are refused', () => {
  const sub = f('instance', 'subdomain', '^[a-z0-9-]+$', 'acme')
  const server = f('serverName', 'server_name', name, 'mcp')
  const refused: Array<[string, string, ConnectionField[]]> = [
    ['unused field', 'https://{instance}.service-now.com/mcp', [sub, server]],
    ['unfilled placeholder', 'https://{instance}.service-now.com/mcp/{other}', [sub]],
    ['no fields', 'https://acme.service-now.com/mcp', []],
    ['subdomain after the first label', 'https://api.{instance}.service-now.com/mcp', [sub]],
    ['subdomain before a single label', 'https://{instance}.com/mcp', [sub]],
    ['host inside a host', 'https://{instance}.service-now.com/mcp', [f('instance', 'host', '^.+$', 'a.example')]],
    ['name in the host', 'https://{serverName}.service-now.com/mcp', [server]],
    ['part of a segment', 'https://{instance}.service-now.com/mcp-{serverName}', [sub, server]],
    ['address with a suffix', '{address}/mcp', [f('address', 'mcp_url', '^.+$', 'https://x.example/m')]],
    ['address inside a host', 'https://{address}/mcp', [f('address', 'mcp_url', '^.+$', 'https://x.example/m')]],
    ['query in the template', 'https://{instance}.service-now.com/mcp?x=1', [sub]],
    ['not https', 'http://{instance}.service-now.com/mcp', [sub]],
  ]
  for (const [label, template, fields] of refused) {
    assert.notEqual(remoteAddressTemplateIssue(template, fields), null, label)
  }
  assert.equal(McpRemoteAddressConfigSchema.safeParse({ transport: 'http', addressTemplate: 'https://{instance}.com/x',
    connectionFields: [sub] }).success, false)
  assert.equal(McpRemoteAddressConfigSchema.safeParse({ transport: 'http', url: 'https://x.example',
    addressTemplate: SERVICES.n8n!.template, connectionFields: SERVICES.n8n!.fields }).success, false)
})
