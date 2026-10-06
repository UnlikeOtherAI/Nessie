import { ApiClientError } from '@nessie/client-core'
import { AGENT_STORE_ERROR_CODES, type AgentStoreErrorCode } from '@nessie/schemas'
import type { TFunction } from 'i18next'

const isAgentStoreErrorCode = (code: string | undefined): code is AgentStoreErrorCode =>
  code !== undefined && (AGENT_STORE_ERROR_CODES as readonly string[]).includes(code)

/** The store's own refusal code on an error, when it carries one. */
export const agentStoreErrorCode = (error: unknown): AgentStoreErrorCode | null =>
  error instanceof ApiClientError && isAgentStoreErrorCode(error.code) ? error.code : null

/**
 * A refusal in the reader's language. A known code has its own sentence;
 * anything else — server prose, a network failure — gets the caller's
 * fallback, because API error text is server-authored English and never UI.
 */
export const agentStoreErrorMessage = (
  error: unknown,
  t: TFunction<'agentStore'>,
  fallback: string,
): string => {
  const code = agentStoreErrorCode(error)
  return code ? t(`errors.${code}`) : fallback
}
