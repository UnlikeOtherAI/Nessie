import type { z } from 'zod'
import type { AgentModelFundingSchema } from '@nessie/schemas'
import type { AgentModelOption, AgentRecord } from '../../../../lib/api-client'
import { modelOptionSource } from './model-options'

type Funding = z.infer<typeof AgentModelFundingSchema>
type ModelPair = Pick<AgentModelOption, 'model' | 'provider'>

const samePair = (left: ModelPair, right: ModelPair) => left.provider === right.provider && left.model === right.model

/** Whether choosing this option returns a built-in to its shared model, clearing the private choice. */
export const isSharedDefaultChoice = (option: AgentModelOption, funding: Funding | undefined): boolean => {
  const sharedDefault = funding?.sharedDefault
  return sharedDefault ? modelOptionSource(option) === 'ledger'
    && !option.modelSubscriptionId && samePair(option, sharedDefault) : false
}

/**
 * What the model-only picker offers.
 *
 * A built-in is one shared row, so a person's choice is private: any of their
 * own plans, any model on their own computers, or any Ledger model their team
 * allows (`options` is already narrowed organisation → team on the server),
 * with the shared model as the way back.
 *
 * Any other agent shown model-only is one this person may fund but not
 * configure: their own plans, beside its current model as a fixed row.
 */
export const modelFundingOptions = (
  options: readonly AgentModelOption[],
  agent: Pick<AgentRecord, 'model' | 'provider' | 'systemManaged'> | undefined,
  funding: Funding | undefined,
): AgentModelOption[] => {
  const personal = options.filter((option) => option.source === 'subscription' || option.source === 'personal_plan')
  if (agent?.systemManaged && funding?.sharedDefault) {
    const sharedDefault = funding.sharedDefault
    const resetDisabled = Boolean(funding.current) && !funding.canRevoke
    const ledger = options.filter((option) => modelOptionSource(option) === 'ledger')
      .map((option) => samePair(option, sharedDefault) ? { ...option, selectionDisabled: resetDisabled } : option)
    const shared = ledger.some((option) => samePair(option, sharedDefault))
      ? [] : [{ ...sharedDefault, selectionDisabled: resetDisabled }]
    const local = options.filter((option) => modelOptionSource(option) === 'local')
    return [...personal, ...local, ...ledger, ...shared]
  }
  return [...personal, ...options.filter((option) =>
    option.source !== 'subscription' && option.source !== 'personal_plan'
    && option.model === agent?.model && option.provider === agent?.provider)
    .map((option) => ({ ...option, selectionDisabled: true }))]
}
