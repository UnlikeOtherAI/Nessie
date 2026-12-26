import type { WebsiteChatConversation, WebsiteChatStartInput } from '@nessie/schemas'
import type { WebsiteChatTransport } from '../index.js'
import type { MemoryStore } from './memory.js'

const VISITOR_OWNERSHIP_REFUSALS = new Set(['VISITOR_TOKEN_INVALID', 'VISITOR_TOKEN_REQUIRED'])

/**
 * Starts a conversation with the browser's remembered visitor id. If a prior
 * `start` committed on the server before its response reached this browser,
 * the server refuses a subsequent token-less start for that visitor id because
 * an open conversation already exists. Rotating once to a fresh visitor id
 * lets the browser recover seamlessly while preserving the ownership check.
 */
export const startConversationWithRecovery = async (
  transport: Pick<WebsiteChatTransport, 'start'>,
  memory: Pick<MemoryStore, 'read' | 'resetVisitor'>,
  input: Omit<WebsiteChatStartInput, 'visitorId'>,
  isDestroyed: () => boolean = () => false,
): Promise<WebsiteChatConversation> => {
  const visitorId = memory.read().visitorId
  try {
    return await transport.start({ ...input, visitorId })
  } catch (detail) {
    if (!isDestroyed() && detail instanceof Error && VISITOR_OWNERSHIP_REFUSALS.has(detail.message)) {
      const freshVisitorId = memory.resetVisitor().visitorId
      return transport.start({ ...input, visitorId: freshVisitorId })
    }
    throw detail
  }
}
