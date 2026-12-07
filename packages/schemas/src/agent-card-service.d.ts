import { z } from 'zod';
/** Server-resolved service mark displayed on a universal card. */
export declare const AgentCardServiceSchema: z.ZodObject<{
    key: z.ZodString;
    label: z.ZodString;
}, "strict", z.ZodTypeAny, {
    label: string;
    key: string;
}, {
    label: string;
    key: string;
}>;
export type AgentCardService = z.infer<typeof AgentCardServiceSchema>;
