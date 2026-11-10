import type { PrismaClient } from '@prisma/client'
import type { ModelConfig } from '@nessie/config'
import { attributionFromActorContext, type LedgerIdentityService } from '@nessie/runtime'
import type { AuthorizedActionContext } from '@nessie/schemas'
import type { OutreachTranslatePort } from '@nessie/team-admin'

import { CommsTranslationError, sendableTranslationPolicy, translateCommsText } from '../translation.js'

/**
 * The team's translation for outreach (docs/standards/outreach.md → "Merge
 * fields and translation"): the same exact-model primitive the Clients inbox
 * translates with, under the team's sendable policy and charged as the person
 * asking. A team with no translation set up has no port, and a batch that
 * asks to translate is then refused `OUTREACH_TRANSLATION_UNAVAILABLE`.
 */
export const createOutreachTranslator = (deps: {
  prisma: PrismaClient
  config: ModelConfig
  ledgerIdentity: LedgerIdentityService | null
  logger: { warn: (bindings: unknown, message: string) => void }
}) => async (actor: AuthorizedActionContext, teamId: string): Promise<OutreachTranslatePort | undefined> => {
  let policy: Awaited<ReturnType<typeof sendableTranslationPolicy>>
  try {
    policy = await sendableTranslationPolicy(deps.prisma, teamId, deps.config)
  } catch (error) {
    if (error instanceof CommsTranslationError && error.code === 'TRANSLATION_DISABLED') return undefined
    throw error
  }
  const attribution = attributionFromActorContext(actor, { systemComponent: 'clients-translation' })
  return async ({ sourceText, targetLanguage }) => {
    const translated = await translateCommsText({
      attribution, config: deps.config, effort: policy.effort, ledgerIdentity: deps.ledgerIdentity, logger: deps.logger,
      model: policy.model, prisma: deps.prisma, provider: policy.provider, sourceText, targetLanguage, teamId,
    })
    return { translatedText: translated.translatedText }
  }
}
