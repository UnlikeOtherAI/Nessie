import type { ZodType, ZodTypeDef } from 'zod'

import { billAttach } from './xero-attach-tool.js'
import { createXeroSession, isXeroAuthError, type XeroHttpOptions } from './xero-client.js'
import {
  BillAttachInputSchema,
  BillDraftCreateInputSchema,
  BillDraftUpdateInputSchema,
  BillGetInputSchema,
  BillsListInputSchema,
  ContactCreateInputSchema,
  ContactsSearchInputSchema,
  EmptyInputSchema,
  ListArchivedInputSchema,
} from './xero-inputs.js'
import type { XeroToolName } from './xero-manifest.js'
import { accountsList, billGet, billsList, contactsSearch, organisationGet, taxRatesList } from './xero-read-tools.js'
import { XeroRequestRefusedError } from './xero-request-policy.js'
import { failure, type XeroAttachmentLoader, type XeroToolContext, type XeroToolResult } from './xero-tool-results.js'
import { billDraftCreate, billDraftUpdate, contactCreate } from './xero-write-tools.js'

/**
 * One handler per tool, each behind its strict input schema. `callXeroTool`
 * is what the worker's in-process dispatch and the connection probe call.
 * A rejected sign-in is the one failure it throws (`XeroAuthError`), so the
 * caller's rejected-credential recovery can take it; every other failure is a
 * result the model reads.
 */

type ToolRunner = (args: unknown, context: XeroToolContext) => Promise<XeroToolResult>

const MAX_ISSUES = 5

const describeInputError = (issues: ReadonlyArray<{ path: (string | number)[]; message: string; code: string }>) => {
  const lines = issues.slice(0, MAX_ISSUES).map((issue) =>
    `${issue.path.length > 0 ? issue.path.join('.') : 'input'}: ${issue.message}`)
  const unknownKey = issues.some((issue) => issue.code === 'unrecognized_keys')
  return `Invalid input — ${lines.join('; ')}.${unknownKey
    ? ' This tool takes only the fields it lists: a bill is always written as a draft supplier bill, and '
      + 'no status, type, payment or approval can be set.'
    : ''}`
}

const tool = <Output, Input>(
  schema: ZodType<Output, ZodTypeDef, Input>,
  run: (input: Output, context: XeroToolContext) => Promise<XeroToolResult>,
): ToolRunner => async (args, context) => {
  const parsed = schema.safeParse(args)
  if (!parsed.success) return failure(describeInputError(parsed.error.issues))
  return run(parsed.data, context)
}

const TOOLS: Readonly<Record<XeroToolName, ToolRunner>> = {
  organisation_get: tool(EmptyInputSchema, (_input, { session }) => organisationGet(session)),
  accounts_list: tool(ListArchivedInputSchema, (input, { session }) => accountsList(session, input)),
  tax_rates_list: tool(ListArchivedInputSchema, (input, { session }) => taxRatesList(session, input)),
  contacts_search: tool(ContactsSearchInputSchema, (input, { session }) => contactsSearch(session, input)),
  bills_list: tool(BillsListInputSchema, (input, { session }) => billsList(session, input)),
  bill_get: tool(BillGetInputSchema, (input, { session }) => billGet(session, input)),
  contact_create: tool(ContactCreateInputSchema, (input, { session }) => contactCreate(session, input)),
  bill_draft_create: tool(BillDraftCreateInputSchema, (input, { session }) => billDraftCreate(session, input)),
  bill_draft_update: tool(BillDraftUpdateInputSchema, (input, { session }) => billDraftUpdate(session, input)),
  bill_attach: tool(BillAttachInputSchema, (input, context) => billAttach(input, context)),
}

const isToolName = (name: string): name is XeroToolName => Object.prototype.hasOwnProperty.call(TOOLS, name)

/** One connection's call: its access token and the organisation it addresses. */
export type XeroToolConnection = {
  accessToken: string
  /** The chosen organisation's tenant id; null until the connection has one. */
  tenantId: string | null
  loadAttachment?: XeroAttachmentLoader
  /** Test seam beneath the one sender. */
  http?: XeroHttpOptions
}

export const callXeroTool = async (
  toolName: string,
  args: unknown,
  connection: XeroToolConnection,
): Promise<XeroToolResult> => {
  if (!isToolName(toolName)) return failure(`Xero has no tool named ${toolName.slice(0, 60)}.`)
  if (connection.tenantId === null) {
    return failure('Xero is connected, but no Xero organisation is chosen for this connection yet. Ask the '
      + 'person to reconnect Xero and choose one.')
  }
  const session = createXeroSession({
    accessToken: connection.accessToken,
    tenantId: connection.tenantId,
    ...(connection.http ? { http: connection.http } : {}),
  })
  try {
    return await TOOLS[toolName](args, {
      session,
      ...(connection.loadAttachment ? { loadAttachment: connection.loadAttachment } : {}),
    })
  } catch (error) {
    if (isXeroAuthError(error)) throw error
    // The allow-list refusing what a handler built is a defect, never the model's doing; say so plainly.
    if (error instanceof XeroRequestRefusedError) return failure(error.message)
    throw error
  }
}
