import { z } from 'zod';
/** Machine keys for card inputs and actions: stable, lowercase, model-authored. */
export declare const AgentCardKeySchema: z.ZodString;
export type AgentCardKey = z.infer<typeof AgentCardKeySchema>;
export declare const AgentCardActionStyleSchema: z.ZodEnum<["primary", "secondary", "danger"]>;
export type AgentCardActionStyle = z.infer<typeof AgentCardActionStyleSchema>;
/**
 * Card-footer actions. A same-app continuation may preserve partial non-secret
 * form values, but only after claiming the card, so stale choices cannot race.
 * A plain same-app link neither answers nor claims the card.
 */
export declare const AgentCardActionSchema: z.ZodEffects<z.ZodObject<{
    key: z.ZodString;
    label: z.ZodString;
    style: z.ZodEnum<["primary", "secondary", "danger"]>;
    submits: z.ZodBoolean;
    collectsValues: z.ZodOptional<z.ZodBoolean>;
    href: z.ZodOptional<z.ZodEffects<z.ZodString, string, string>>;
}, "strict", z.ZodTypeAny, {
    label: string;
    style: "primary" | "secondary" | "danger";
    key: string;
    submits: boolean;
    href?: string | undefined;
    collectsValues?: boolean | undefined;
}, {
    label: string;
    style: "primary" | "secondary" | "danger";
    key: string;
    submits: boolean;
    href?: string | undefined;
    collectsValues?: boolean | undefined;
}>, {
    label: string;
    style: "primary" | "secondary" | "danger";
    key: string;
    submits: boolean;
    href?: string | undefined;
    collectsValues?: boolean | undefined;
}, {
    label: string;
    style: "primary" | "secondary" | "danger";
    key: string;
    submits: boolean;
    href?: string | undefined;
    collectsValues?: boolean | undefined;
}>;
export type AgentCardAction = z.infer<typeof AgentCardActionSchema>;
