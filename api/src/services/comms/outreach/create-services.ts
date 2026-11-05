import type { CommsSmsRuntime } from '@nessie/team-admin'

import type { RouteDeps } from '../../../routes/types.js'
import { createContactServiceDeps } from '../contacts/deps.js'
import type { resolveCrmRecordProvider } from '../crm-records/resolution.js'
import { deepCrmConnectionFor, type resolveCustomerProvider } from '../customer-provider-resolution.js'
import { createOutreachQuoter } from './quote.js'
import type { OutreachAudienceLimits, OutreachServices } from './services.js'
import { createOutreachTranslator } from './translate.js'

export type OutreachServiceOptions = {
  audienceLimits?: Partial<OutreachAudienceLimits>
  resolveProvider?: typeof resolveCustomerProvider
  resolveRecordProvider?: typeof resolveCrmRecordProvider
  translatorFor?: OutreachServices['translatorFor']
  quoteFor?: OutreachServices['quoteFor']
}

/** One composition boundary for HTTP routes, approvals and paired MCP clients. */
export const createOutreachServices = (
  deps: RouteDeps,
  input: { sms: CommsSmsRuntime | null; logger: { warn: (bindings: unknown, message: string) => void } },
  options: OutreachServiceOptions = {},
): OutreachServices => ({
  audienceLimits: options.audienceLimits ?? {},
  contacts: createContactServiceDeps({
    deepCrm: deepCrmConnectionFor(deps),
    embeddingModel: deps.sharedModelClient?.embeddingModel ?? null,
    encryptionKeyRing: deps.encryptionKeyRing,
    personDisplays: deps.personDisplays,
    prisma: deps.prisma,
    ...(options.resolveProvider ? { resolveProvider: options.resolveProvider } : {}),
    ...(options.resolveRecordProvider ? { resolveRecordProvider: options.resolveRecordProvider } : {}),
  }),
  prisma: deps.prisma,
  quoteFor: options.quoteFor ?? createOutreachQuoter({ assuranceResolver: deps.uoaAssuranceResolver,
    logger: input.logger, prisma: deps.prisma, sms: input.sms }),
  translatorFor: options.translatorFor ?? createOutreachTranslator({ config: deps.config.model,
    ledgerIdentity: deps.ledgerIdentity, logger: input.logger, prisma: deps.prisma }),
})

export const lazyOutreachServices = (
  deps: RouteDeps,
  input: Parameters<typeof createOutreachServices>[1],
  options: OutreachServiceOptions = {},
): (() => OutreachServices) => {
  let services: OutreachServices | undefined
  return () => (services ??= createOutreachServices(deps, input, options))
}
