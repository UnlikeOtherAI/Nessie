import { z } from 'zod';
/**
 * What a Nessie-managed agent *is*, for a reader who may look but not touch.
 *
 * `isAgentVisibleToUser` hard-codes `systemManaged: false`, so a global agent's
 * operational reads (status, activity, messages, children) 404 on it
 * deliberately: it is an organisation-wide singleton whose activity spans every
 * member's private DM. Its configuration is not operational, and this is the
 * shape of that half — produced by `readAgentRecordForActor`, consumed by the
 * `agent_read` assistant tool.
 *
 * The admin does not fetch it: the agent detail page renders a global agent
 * through the ordinary Agent Designer form, disabled, seeded from the entitled
 * agent list it already holds.
 *
 * Spec: docs/plans/2026-09-02-agent-designer-global-agent.md (D4).
 */
export declare const AgentConfigProjectionSchema: z.ZodObject<{
    agentKind: z.ZodOptional<z.ZodEnum<["shared", "personal_assistant"]>>;
    effort: z.ZodOptional<z.ZodEnum<["none", "low", "medium", "high", "xhigh", "max"]>>;
    contextStrategy: z.ZodOptional<z.ZodEnum<["standard", "agent_managed"]>>;
    id: z.ZodString;
    /** The level of the organisation's models; unused while the agent is on a person's own model. */
    modelTier: z.ZodOptional<z.ZodEnum<["low", "medium", "high", "xhigh", "max", "ultra"]>>;
    /** Thinking on the level (`quick`, `deep`, null for Standard); unused on a person's own model. */
    thinking: z.ZodOptional<z.ZodNullable<z.ZodEnum<["quick", "deep"]>>>;
    model: z.ZodOptional<z.ZodString>;
    modelSubscriptionId: z.ZodOptional<z.ZodString>;
    localInferenceBindingId: z.ZodOptional<z.ZodString>;
    name: z.ZodString;
    owner: z.ZodNullable<z.ZodObject<{
        userId: z.ZodString;
        displayName: z.ZodOptional<z.ZodString>;
        avatarAttachmentId: z.ZodOptional<z.ZodNullable<z.ZodString>>;
        ownerState: z.ZodEnum<["active", "deactivated", "unknown"]>;
    }, "strip", z.ZodTypeAny, {
        userId: string;
        ownerState: "unknown" | "active" | "deactivated";
        displayName?: string | undefined;
        avatarAttachmentId?: string | null | undefined;
    }, {
        userId: string;
        ownerState: "unknown" | "active" | "deactivated";
        displayName?: string | undefined;
        avatarAttachmentId?: string | null | undefined;
    }>>;
    provider: z.ZodOptional<z.ZodString>;
    role: z.ZodString;
    defaultRunCreditCap: z.ZodOptional<z.ZodNullable<z.ZodEffects<z.ZodString, string, string>>>;
    systemManaged: z.ZodBoolean;
    systemPrompt: z.ZodOptional<z.ZodString>;
    todosEnabled: z.ZodBoolean;
    toolPolicy: z.ZodOptional<z.ZodRecord<z.ZodString, z.ZodBoolean>>;
    voiceName: z.ZodOptional<z.ZodNullable<z.ZodEnum<["marin", "cedar", "pearl", "quartz", "ripple", "halo", "vesper", "willow", "stone", "gleam", "meridian", "sage", "coral", "ash", "verse", "ballad", "alloy", "echo", "shimmer", "Charon", "Puck", "Kore", "Fenrir", "Aoede", "Leda", "Orus", "Zephyr"]>>>;
    visibility: z.ZodEnum<["team", "private"]>;
}, "strip", z.ZodTypeAny, {
    id: string;
    name: string;
    role: string;
    owner: {
        userId: string;
        ownerState: "unknown" | "active" | "deactivated";
        displayName?: string | undefined;
        avatarAttachmentId?: string | null | undefined;
    } | null;
    visibility: "team" | "private";
    systemManaged: boolean;
    todosEnabled: boolean;
    provider?: string | undefined;
    thinking?: "quick" | "deep" | null | undefined;
    model?: string | undefined;
    voiceName?: "marin" | "cedar" | "pearl" | "quartz" | "ripple" | "halo" | "vesper" | "willow" | "stone" | "gleam" | "meridian" | "sage" | "coral" | "ash" | "verse" | "ballad" | "alloy" | "echo" | "shimmer" | "Charon" | "Puck" | "Kore" | "Fenrir" | "Aoede" | "Leda" | "Orus" | "Zephyr" | null | undefined;
    agentKind?: "shared" | "personal_assistant" | undefined;
    systemPrompt?: string | undefined;
    modelSubscriptionId?: string | undefined;
    effort?: "none" | "low" | "medium" | "high" | "xhigh" | "max" | undefined;
    modelTier?: "low" | "medium" | "high" | "xhigh" | "max" | "ultra" | undefined;
    localInferenceBindingId?: string | undefined;
    contextStrategy?: "standard" | "agent_managed" | undefined;
    defaultRunCreditCap?: string | null | undefined;
    toolPolicy?: Record<string, boolean> | undefined;
}, {
    id: string;
    name: string;
    role: string;
    owner: {
        userId: string;
        ownerState: "unknown" | "active" | "deactivated";
        displayName?: string | undefined;
        avatarAttachmentId?: string | null | undefined;
    } | null;
    visibility: "team" | "private";
    systemManaged: boolean;
    todosEnabled: boolean;
    provider?: string | undefined;
    thinking?: "quick" | "deep" | null | undefined;
    model?: string | undefined;
    voiceName?: "marin" | "cedar" | "pearl" | "quartz" | "ripple" | "halo" | "vesper" | "willow" | "stone" | "gleam" | "meridian" | "sage" | "coral" | "ash" | "verse" | "ballad" | "alloy" | "echo" | "shimmer" | "Charon" | "Puck" | "Kore" | "Fenrir" | "Aoede" | "Leda" | "Orus" | "Zephyr" | null | undefined;
    agentKind?: "shared" | "personal_assistant" | undefined;
    systemPrompt?: string | undefined;
    modelSubscriptionId?: string | undefined;
    effort?: "none" | "low" | "medium" | "high" | "xhigh" | "max" | undefined;
    modelTier?: "low" | "medium" | "high" | "xhigh" | "max" | "ultra" | undefined;
    localInferenceBindingId?: string | undefined;
    contextStrategy?: "standard" | "agent_managed" | undefined;
    defaultRunCreditCap?: string | null | undefined;
    toolPolicy?: Record<string, boolean> | undefined;
}>;
export type AgentConfigProjectionRecord = z.infer<typeof AgentConfigProjectionSchema>;
