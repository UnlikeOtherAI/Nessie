import { z } from 'zod';
/**
 * The fields every model option carries, whichever purse it spends — and all a
 * Ledger pair has. Simple model choices offer exactly these
 * (`ModelTierChoiceSchema`), so the two stay one definition.
 */
export declare const AgentModelOptionFieldsSchema: z.ZodObject<{
    provider: z.ZodString;
    providerDisplayName: z.ZodString;
    model: z.ZodString;
    displayName: z.ZodString;
    description: z.ZodOptional<z.ZodString>;
}, "strip", z.ZodTypeAny, {
    provider: string;
    model: string;
    providerDisplayName: string;
    displayName: string;
    description?: string | undefined;
}, {
    provider: string;
    model: string;
    providerDisplayName: string;
    displayName: string;
    description?: string | undefined;
}>;
/**
 * A chat-completions model that the deployment's Ledger bearer is currently
 * permitted to invoke. `provider` is Ledger's service id, not a credential or
 * browser-callable endpoint.
 */
export declare const AgentModelOptionSchema: z.ZodEffects<z.ZodObject<{
    provider: z.ZodString;
    providerDisplayName: z.ZodString;
    model: z.ZodString;
    displayName: z.ZodString;
    description: z.ZodOptional<z.ZodString>;
} & {
    /**
     * Which purse this option spends. Optional rather than defaulted so the
     * schema's input and output types stay identical — a `.default()` here makes
     * every consumer that passes a parsed value onward fight the divergence.
     * Absent means `ledger`.
     */
    contextWindowTokens: z.ZodOptional<z.ZodNumber>;
    /**
     * A local model only: where its context window comes from. `reported` by the
     * computer's provider, or `entered` by its owner because the provider reports
     * none. Absent on a local model means nobody knows it yet, so the owner is asked.
     */
    localContextSource: z.ZodOptional<z.ZodEnum<["reported", "entered"]>>;
    modelAvailability: z.ZodOptional<z.ZodEnum<["listed", "unverified", "unavailable"]>>;
    source: z.ZodOptional<z.ZodEnum<["ledger", "subscription", "local", "personal_plan"]>>;
    inferenceSource: any;
    /**
     * Set only on a `subscription` option: WHICH linked account it spends. A
     * person may link two accounts at one provider, and the pair
     * (provider, model) cannot tell them apart — so the pointer travels with the
     * option and is what the agent stores.
     */
    modelSubscriptionId: z.ZodOptional<z.ZodString>;
    /** Set only on a `subscription` option, for the account picker. */
    accountLabel: z.ZodOptional<z.ZodString>;
    fundingTeamName: z.ZodOptional<z.ZodString>;
    fundingOwnerName: z.ZodOptional<z.ZodString>;
    /** Display-only current assignment, never a selectable grant to another account. */
    selectionDisabled: z.ZodOptional<z.ZodBoolean>;
    /**
     * Present only for an observed model on the caller's own local host. These
     * are an exact, server-issued selection token, never a browser supplied
     * endpoint or a claim that another person's machine can be used.
     */
    localInferenceHostId: z.ZodOptional<z.ZodString>;
    localManifestDigest: z.ZodOptional<z.ZodString>;
    /**
     * A local model only: Claude Code or Codex signed in on that computer
     * (executor docs/local-cli-engines.md). Its prompts go to the CLI's provider
     * under the computer owner's own plan; they do not stay on the computer.
     */
    localCliEngine: any;
    /** The computer a local model runs on, as its owner named it. */
    localComputerLabel: z.ZodOptional<z.ZodString>;
}, "strip", z.ZodTypeAny, {
    [x: string]: any;
    provider?: unknown;
    providerDisplayName?: unknown;
    model?: unknown;
    displayName?: unknown;
    description?: unknown;
    contextWindowTokens?: unknown;
    localContextSource?: unknown;
    modelAvailability?: unknown;
    source?: unknown;
    inferenceSource?: unknown;
    modelSubscriptionId?: unknown;
    accountLabel?: unknown;
    fundingTeamName?: unknown;
    fundingOwnerName?: unknown;
    selectionDisabled?: unknown;
    localInferenceHostId?: unknown;
    localManifestDigest?: unknown;
    localCliEngine?: unknown;
    localComputerLabel?: unknown;
}, {
    [x: string]: any;
    provider?: unknown;
    providerDisplayName?: unknown;
    model?: unknown;
    displayName?: unknown;
    description?: unknown;
    contextWindowTokens?: unknown;
    localContextSource?: unknown;
    modelAvailability?: unknown;
    source?: unknown;
    inferenceSource?: unknown;
    modelSubscriptionId?: unknown;
    accountLabel?: unknown;
    fundingTeamName?: unknown;
    fundingOwnerName?: unknown;
    selectionDisabled?: unknown;
    localInferenceHostId?: unknown;
    localManifestDigest?: unknown;
    localCliEngine?: unknown;
    localComputerLabel?: unknown;
}>, {
    [x: string]: any;
    provider?: unknown;
    providerDisplayName?: unknown;
    model?: unknown;
    displayName?: unknown;
    description?: unknown;
    contextWindowTokens?: unknown;
    localContextSource?: unknown;
    modelAvailability?: unknown;
    source?: unknown;
    inferenceSource?: unknown;
    modelSubscriptionId?: unknown;
    accountLabel?: unknown;
    fundingTeamName?: unknown;
    fundingOwnerName?: unknown;
    selectionDisabled?: unknown;
    localInferenceHostId?: unknown;
    localManifestDigest?: unknown;
    localCliEngine?: unknown;
    localComputerLabel?: unknown;
}, {
    [x: string]: any;
    provider?: unknown;
    providerDisplayName?: unknown;
    model?: unknown;
    displayName?: unknown;
    description?: unknown;
    contextWindowTokens?: unknown;
    localContextSource?: unknown;
    modelAvailability?: unknown;
    source?: unknown;
    inferenceSource?: unknown;
    modelSubscriptionId?: unknown;
    accountLabel?: unknown;
    fundingTeamName?: unknown;
    fundingOwnerName?: unknown;
    selectionDisabled?: unknown;
    localInferenceHostId?: unknown;
    localManifestDigest?: unknown;
    localCliEngine?: unknown;
    localComputerLabel?: unknown;
}>;
export type AgentModelOption = z.infer<typeof AgentModelOptionSchema>;
