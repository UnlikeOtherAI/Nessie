import { z } from 'zod'
import { ExecutorInferenceSourceSchema } from '@nessie/executor-protocol/personal-inference-authority'
import { LocalCliEngineSchema } from '@nessie/executor-protocol/local-cli-engine'

/**
 * The fields every model option carries, whichever purse it spends — and all a
 * Ledger pair has. Simple model choices offer exactly these
 * (`ModelTierChoiceSchema`), so the two stay one definition.
 */
export const AgentModelOptionFieldsSchema = z.object({
  provider: z.string().min(1),
  providerDisplayName: z.string().min(1),
  model: z.string().min(1),
  displayName: z.string().min(1),
  description: z.string().min(1).optional(),
})

/**
 * A chat-completions model that the deployment's Ledger bearer is currently
 * permitted to invoke. `provider` is Ledger's service id, not a credential or
 * browser-callable endpoint.
 */
export const AgentModelOptionSchema = AgentModelOptionFieldsSchema.extend({
  /**
   * Which purse this option spends. Optional rather than defaulted so the
   * schema's input and output types stay identical — a `.default()` here makes
   * every consumer that passes a parsed value onward fight the divergence.
   * Absent means `ledger`.
   */
  contextWindowTokens: z.number().int().positive().optional(),
  /**
   * A local model only: where its context window comes from. `reported` by the
   * computer's provider, or `entered` by its owner because the provider reports
   * none. Absent on a local model means nobody knows it yet, so the owner is asked.
   */
  localContextSource: z.enum(['reported', 'entered']).optional(),
  modelAvailability: z.enum(['listed', 'unverified', 'unavailable']).optional(),
  source: z.enum(['ledger', 'subscription', 'local', 'personal_plan']).optional(),
  inferenceSource: ExecutorInferenceSourceSchema.options[1].optional(),
  /**
   * Set only on a `subscription` option: WHICH linked account it spends. A
   * person may link two accounts at one provider, and the pair
   * (provider, model) cannot tell them apart — so the pointer travels with the
   * option and is what the agent stores.
   */
  modelSubscriptionId: z.string().uuid().optional(),
  /** Set only on a `subscription` option, for the account picker. */
  accountLabel: z.string().min(1).optional(),
  fundingTeamName: z.string().min(1).optional(),
  fundingOwnerName: z.string().min(1).optional(),
  /** Display-only current assignment, never a selectable grant to another account. */
  selectionDisabled: z.boolean().optional(),
  /**
   * Present only for an observed model on the caller's own local host. These
   * are an exact, server-issued selection token, never a browser supplied
   * endpoint or a claim that another person's machine can be used.
   */
  localInferenceHostId: z.string().uuid().optional(),
  localManifestDigest: z.string().regex(/^[a-f0-9]{64}$/).optional(),
  /** On an agent's catalogue, identifies the exact computer and build it already uses. */
  localInferenceBindingId: z.string().uuid().optional(),
  /**
   * A local model only: Claude Code or Codex signed in on that computer
   * (executor docs/local-cli-engines.md). Its prompts go to the CLI's provider
   * under the computer owner's own plan; they do not stay on the computer.
   */
  localCliEngine: LocalCliEngineSchema.optional(),
  teamCodex: z.literal(true).optional(),
  /**
   * The caller's own Codex sign-in, offered for a team agent they own. Choosing it takes their
   * explicit yes (`ownPlanForTeam`): everyone's work with that agent then uses their plan.
   */
  ownCodex: z.literal(true).optional(),
  /** The computer a local model runs on, as its owner named it. */
  localComputerLabel: z.string().min(1).optional(),
  /**
   * A local model only: the app on the owner's computer that answers with it.
   * A code, so each client says it in its reader's language; `description`
   * says the same in English for phone apps that predate this field.
   */
  localRuntime: z.enum(['nessie_computer', 'nessie_desktop']).optional(),
}).superRefine((value, context) => {
  const personal = value.source === 'personal_plan'
  if (personal && (value.provider !== 'executor/chatgpt' || !value.inferenceSource)) {
    context.addIssue({ code: z.ZodIssueCode.custom, message: 'Personal plans require their exact cloud source.' })
  }
  if (!personal && value.inferenceSource) {
    context.addIssue({ code: z.ZodIssueCode.custom, message: 'Only a personal plan carries its cloud source.' })
  }
  const isLocal = value.source === 'local' || personal
  if (isLocal && (!value.localInferenceHostId || !value.localManifestDigest
    || (!personal && value.provider !== 'local/ollama'))) {
    context.addIssue({ code: z.ZodIssueCode.custom, message: 'A local model must carry its host and manifest.' })
  }
  if (value.teamCodex && (value.source !== 'local' || value.localCliEngine !== 'codex')) {
    context.addIssue({ code: z.ZodIssueCode.custom, message: 'Team approval requires a computer Codex profile.' })
  }
  if (value.ownCodex && (value.teamCodex || value.source !== 'local' || value.localCliEngine !== 'codex')) {
    context.addIssue({ code: z.ZodIssueCode.custom, message: 'An own Codex plan is a computer Codex sign-in.' })
  }
  if (!isLocal && (value.localInferenceHostId || value.localManifestDigest || value.localCliEngine
    || value.localInferenceBindingId)) {
    context.addIssue({ code: z.ZodIssueCode.custom, message: 'Only a local model may carry local host metadata.' })
  }
})
export type AgentModelOption = z.infer<typeof AgentModelOptionSchema>
