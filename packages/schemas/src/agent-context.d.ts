import { z } from 'zod';
/** Live working context choice; independent of goal mode and background learning. */
export declare const AgentContextStrategySchema: z.ZodEnum<["standard", "agent_managed"]>;
export type AgentContextStrategy = z.infer<typeof AgentContextStrategySchema>;
/** New runs pin these values. Resumes cannot read later mutable agent settings. */
export declare const RunContextPolicySnapshotSchema: z.ZodObject<{
    strategy: z.ZodEnum<["standard", "agent_managed"]>;
    policyRevision: z.ZodString;
    viewRevision: z.ZodNumber;
}, "strict", z.ZodTypeAny, {
    strategy: "standard" | "agent_managed";
    policyRevision: string;
    viewRevision: number;
}, {
    strategy: "standard" | "agent_managed";
    policyRevision: string;
    viewRevision: number;
}>;
export type RunContextPolicySnapshot = z.infer<typeof RunContextPolicySnapshotSchema>;
