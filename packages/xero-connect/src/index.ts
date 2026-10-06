/**
 * @nessie/xero-connect — Nessie's own Xero connector (docs/standards/xero.md).
 *
 * A catalogue app whose tools are Nessie's code, dispatched in-process: the
 * manifest the registry projects, one handler per tool, the one function that
 * sends a request with credential destination and payload validity checks.
 * Named draft handlers preserve their draft contract; the transport does not
 * impose accounting policy on other operations.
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
