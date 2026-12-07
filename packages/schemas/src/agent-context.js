import { z } from 'zod';
/** Live working context choice; independent of goal mode and background learning. */
export const AgentContextStrategySchema = z.enum(['standard', 'agent_managed']);
/** New runs pin these values. Resumes cannot read later mutable agent settings. */
export const RunContextPolicySnapshotSchema = z.object({
    strategy: AgentContextStrategySchema,
    policyRevision: z.string().min(1).max(200),
    viewRevision: z.number().int().nonnegative(),
}).strict();
