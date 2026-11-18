import { z } from 'zod'

import {
  addressTemplateIssue,
  addressTemplateKeys,
  ConnectionFieldsSchema,
  type ConnectionField,
} from './connection-fields.js'

/**
 * A remote MCP server whose address belongs to each customer: a ServiceNow
 * instance, a Dataverse environment, a self-hosted n8n
 * (docs/standards/mcp-connectors.md → "Remotes at the customer's own
 * address"). The signed owned catalogue publishes the address as a template
 * and declares, with the shared connection-field contract, the values a
 * person supplies to fill it.
 *
 * The catalogue row keeps this as its `defaultTransportConfig`, with no `url`,
 * so nothing can dial the template itself: a connection's own transport holds
 * the address its fields filled, and every credential is sealed with those
 * values (`@nessie/mcp-manage` `remote-address.ts`).
 */

/**
 * Why a remote's address template does not fit its fields, or null when it
 * does: every placeholder is a declared field standing where its kind belongs
 * (`addressTemplateIssue`: a subdomain as the first label before a fixed
 * domain, a host or address only as the whole of it, a name as one whole path
 * segment), and every declared field is used, because a remote's fields exist
 * only to build its address.
 */
export const remoteAddressTemplateIssue = (template: string, fields: readonly ConnectionField[]): string | null => {
  if (!fields.length) return 'A templated address declares at least one field'
  const issue = addressTemplateIssue(template, fields)
  if (issue) return issue
  const used = new Set(addressTemplateKeys(template))
  const unused = fields.find((field) => !used.has(field.key))
  return unused ? `{${unused.key}} is declared but the address does not use it` : null
}

export const McpRemoteAddressConfigSchema = z.object({
  transport: z.enum(['http', 'sse']),
  addressTemplate: z.string().min(1).max(2000),
  connectionFields: ConnectionFieldsSchema,
}).strict().superRefine((config, ctx) => {
  const issue = remoteAddressTemplateIssue(config.addressTemplate, config.connectionFields)
  if (issue) ctx.addIssue({ code: 'custom', path: ['addressTemplate'], message: issue })
})
export type McpRemoteAddressConfig = z.infer<typeof McpRemoteAddressConfigSchema>
