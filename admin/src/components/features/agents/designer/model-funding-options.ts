import type { z } from 'zod'
import type { AgentModelFundingSchema } from '@nessie/schemas'
import type { AgentModelOption, AgentRecord } from '../../../../lib/api-client'

/** Built-ins can choose a personal plan or return to their actual shared model. */
export const modelFundingOptions = (
  options: readonly AgentModelOption[],
  agent: Pick<AgentRecord, 'model' | 'provider' | 'systemManaged'> | undefined,
  funding: z.infer<typeof AgentModelFundingSchema> | undefined,
): AgentModelOption[] => {
  const personal = options.filter((option) => option.source === 'subscription')
  if (agent?.systemManaged && funding?.sharedDefault) return [...personal, {
    ...funding.sharedDefault, selectionDisabled: Boolean(funding.current) && !funding.canRevoke,
  }]
  return [...personal, ...options.filter((option) => option.source !== 'subscription'
    && option.model === agent?.model && option.provider === agent?.provider)
    .map((option) => ({ ...option, selectionDisabled: true }))]
}
