/**
 * @nessie/xero-connect — Nessie's own Xero connector (docs/standards/xero.md).
 *
 * A catalogue app whose tools are Nessie's code, dispatched in-process: the
 * manifest the registry projects, one handler per tool, the one function that
 * sends a request to Xero, and the request allow-list that function asks
 * first. It can read the books and create or change draft supplier bills,
 * their files and contacts; no code path in it approves, authorises, voids,
 * deletes, emails or pays anything.
 */

export * from './xero-catalogue.js'
export {
  assertXeroRequestAllowed,
  decodeAttachmentName,
  isXeroGuid,
  XERO_ACCOUNTING_PATH,
  XERO_API_ORIGIN,
  XERO_ATTACHMENT_MAX_BYTES,
  XERO_CONNECTIONS_PATH,
  XeroRequestRefusedError,
  type XeroStoredInvoice,
  type XeroStoredInvoices,
} from './xero-request-policy.js'
export {
  createXeroSession,
  isXeroAuthError,
  listXeroConnections,
  sendXeroRequest,
  xeroAccountingUrl,
  XeroAuthError,
  type XeroConnection,
  type XeroHttpOptions,
  type XeroLimits,
  type XeroOutcome,
  type XeroSendInput,
  type XeroSession,
} from './xero-client.js'
export { XERO_TOOL_DESCRIPTORS, type XeroToolDescriptor, type XeroToolName } from './xero-manifest.js'
export { billIdempotencyKey } from './xero-bill-body.js'
export { callXeroTool, type XeroToolConnection } from './xero-tools.js'
export type {
  XeroAttachmentFile,
  XeroAttachmentLoad,
  XeroAttachmentLoader,
  XeroToolResult,
} from './xero-tool-results.js'
