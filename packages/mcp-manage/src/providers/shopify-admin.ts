import { Kind, parse, type DocumentNode, type FieldNode, type SelectionSetNode } from 'graphql'
import { z } from 'zod/v4'
import { connectionFieldSetOf, openSealedConnection } from '../connection-fields.js'
import type { FirstPartyCall } from '../first-party-providers.js'
import { readProviderJson } from './first-party-http.js'
import { operation } from './provider-operation.js'

const input = {
  document: z.string().min(1).max(100_000).describe('One executable Shopify Admin GraphQL operation, with optional fragments.'),
  variables: z.record(z.string(), z.json()).optional().describe('GraphQL variable values keyed by variable name.'),
}

const record = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)

const invalid = (output: string) => ({ success: false, output })

async function request(connection: FirstPartyCall, document: string, variables?: Record<string, unknown>) {
  const opened = openSealedConnection(connectionFieldSetOf({ provider: 'shopify-admin' }), connection.accessToken)
  if (!opened) return invalid('Reconnect Shopify Admin to select the store.')
  return readProviderJson({
    provider: 'Shopify Admin',
    url: `https://${opened.values.store}.myshopify.com/admin/api/2026-10/graphql.json`,
    method: 'POST', body: { query: document, variables }, accessToken: opened.credential,
    credentialHeader: { name: 'X-Shopify-Access-Token', prefix: '' }, http: connection.http,
  })
}

// Match the fields the caller selected to the response keys, including aliases and named fragments.
function mutationHasErrors(document: DocumentNode, selection: SelectionSetNode, data: Record<string, unknown>) {
  const fragments = new Map(document.definitions.flatMap(d => d.kind === Kind.FRAGMENT_DEFINITION
    ? [[d.name.value, d.selectionSet] as const] : []))
  const fieldsOf = (root: SelectionSetNode): FieldNode[] => {
    const fields: FieldNode[] = []
    const seen = new Set<SelectionSetNode>()
    const pending = [root]
    while (pending.length) {
      const set = pending.pop()!
      if (seen.has(set)) continue
      seen.add(set)
      for (const node of set.selections) {
        if (node.kind === Kind.FIELD) fields.push(node)
        else {
          const nested = node.kind === Kind.INLINE_FRAGMENT ? node.selectionSet : fragments.get(node.name.value)
          if (nested) pending.push(nested)
        }
      }
    }
    return fields
  }
  return fieldsOf(selection).some(root => {
    const payload = data[root.alias?.value ?? root.name.value]
    return record(payload) && !!root.selectionSet && fieldsOf(root.selectionSet).some(field => {
      const errors = payload[field.alias?.value ?? field.name.value]
      return field.name.value === 'userErrors' && Array.isArray(errors) && errors.length > 0
    })
  })
}

async function execute(kind: 'query' | 'mutation', document: string,
  variables: Record<string, unknown> | undefined, connection: FirstPartyCall) {
  let parsed: DocumentNode
  try { parsed = parse(document, { maxTokens: 12_000 }) } catch {
    return invalid('The GraphQL document is invalid or too large.')
  }
  const operations = parsed.definitions.filter(d => d.kind !== Kind.FRAGMENT_DEFINITION)
  const [op] = operations
  if (operations.length !== 1 || op?.kind !== Kind.OPERATION_DEFINITION || op.operation !== kind) {
    return invalid(`Submit exactly one GraphQL ${kind} with optional fragments.`)
  }
  const result = await request(connection, document, variables)
  if (!result.success) return result
  const response: unknown = JSON.parse(result.output)
  if (!record(response)) return invalid('Shopify returned an unexpected response.')
  // Keep partial data and Shopify's field-level diagnostics together. A mutation may have partially succeeded.
  if (Array.isArray(response.errors) && response.errors.length > 0) return { ...result, success: false }
  if (!record(response.data)) return invalid('Shopify returned no operation data.')
  if (kind === 'mutation' && mutationHasErrors(parsed, op.selectionSet, response.data)) {
    return { ...result, success: false }
  }
  return result
}

export const shopifyAdminOperations = [
  operation('store_access', 'Check Shopify store access',
    'Identify the connected shop and list the access scopes Shopify granted this installation.', 'read', {},
    (_, c) => execute('query', '{ shop { id name myshopifyDomain } currentAppInstallation { accessScopes { handle } } }', undefined, c)),
  operation('admin_query', 'Read Shopify store data',
    'Run one Shopify Admin GraphQL query. Use introspection to discover types and fields. Page through connections with cursors.',
    'read', input, (a, c) => execute('query', a.document, a.variables, c)),
  operation('admin_mutation', 'Change the Shopify store',
    'Run one Shopify Admin GraphQL mutation after approval. Select userErrors { field message } where available. Read the returned record to verify a change before retrying.',
    'write', input, (a, c) => execute('mutation', a.document, a.variables, c)),
]
