import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import type { LedgerIdentityService } from '@nessie/runtime'

/**
 * Who the Designer's sidebar calls the model for. The usage record itself is
 * written by the chat loop both designers share (`chat-tool-loop.ts`).
 */
export type DesignerUsageContext = {
  actorContext: AuthorizedActionContext
  /** Resolved once per request so usage records name the model actually called. */
  designerModel: string
  /** That model's real completion capacity (`resolveDesignerOutputTokens`), absent when unpublished. */
  maxOutputTokens?: number
  ledgerIdentity: LedgerIdentityService | null
  modelProvider: string
  prisma: PrismaClient
}
