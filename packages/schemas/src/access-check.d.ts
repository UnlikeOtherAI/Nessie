import { z } from 'zod';
/**
 * Where the agent is being asked from:
 * - `direct` — the viewer's own conversation with the agent (the viewer asks);
 * - `channel:<id>` — a conversation the viewer can open, asked by the viewer;
 * - `unattended` — a schedule or a trigger, with no person asking.
 */
export type AccessCheckContext = {
    kind: 'direct';
} | {
    kind: 'unattended';
} | {
    kind: 'channel';
    channelId: string;
};
export declare const parseAccessCheckContext: (value: string | undefined) => AccessCheckContext | null;
export declare const formatAccessCheckContext: (context: AccessCheckContext) => string;
/**
 * The steps, always in this order. A step that does not apply to an account's
 * kind is `skip`, so every answer reads the same way down the page.
 */
export declare const ACCESS_CHECK_STEP_IDS: readonly ["account", "provider", "agent", "tools", "context", "policy"];
export declare const AccessCheckStepIdSchema: z.ZodEnum<["account", "provider", "agent", "tools", "context", "policy"]>;
export type AccessCheckStepId = z.infer<typeof AccessCheckStepIdSchema>;
export declare const AccessCheckOutcomeSchema: z.ZodEnum<["pass", "fail", "warn", "skip"]>;
export type AccessCheckOutcome = z.infer<typeof AccessCheckOutcomeSchema>;
/**
 * The one authorised remedy for a failed step. `code` names the act; `href`
 * is where the viewer does it, present only when the viewer may open it.
 */
export declare const AccessCheckRemedySchema: z.ZodObject<{
    code: z.ZodEnum<["reconnect", "grant_capability", "unblock_capability", "allow_agent", "turn_on_tools", "choose_mailbox", "ask_owner", "ask_admin", "place_agent", "finish_setup"]>;
    label: any;
    href: z.ZodNullable<z.ZodString>;
}, "strip", z.ZodTypeAny, {
    [x: string]: any;
    code?: unknown;
    label?: unknown;
    href?: unknown;
}, {
    [x: string]: any;
    code?: unknown;
    label?: unknown;
    href?: unknown;
}>;
export type AccessCheckRemedy = z.infer<typeof AccessCheckRemedySchema>;
export declare const AccessCheckStepSchema: z.ZodObject<{
    id: z.ZodEnum<["account", "provider", "agent", "tools", "context", "policy"]>;
    label: any;
    outcome: z.ZodEnum<["pass", "fail", "warn", "skip"]>;
    reason: z.ZodObject<{
        code: any;
        sentence: any;
    }, "strip", z.ZodTypeAny, {
        [x: string]: any;
        code?: unknown;
        sentence?: unknown;
    }, {
        [x: string]: any;
        code?: unknown;
        sentence?: unknown;
    }>;
    remedy: z.ZodNullable<z.ZodObject<{
        code: z.ZodEnum<["reconnect", "grant_capability", "unblock_capability", "allow_agent", "turn_on_tools", "choose_mailbox", "ask_owner", "ask_admin", "place_agent", "finish_setup"]>;
        label: any;
        href: z.ZodNullable<z.ZodString>;
    }, "strip", z.ZodTypeAny, {
        [x: string]: any;
        code?: unknown;
        label?: unknown;
        href?: unknown;
    }, {
        [x: string]: any;
        code?: unknown;
        label?: unknown;
        href?: unknown;
    }>>;
}, "strip", z.ZodTypeAny, {
    [x: string]: any;
    id?: unknown;
    label?: unknown;
    outcome?: unknown;
    reason?: unknown;
    remedy?: unknown;
}, {
    [x: string]: any;
    id?: unknown;
    label?: unknown;
    outcome?: unknown;
    reason?: unknown;
    remedy?: unknown;
}>;
export type AccessCheckStep = z.infer<typeof AccessCheckStepSchema>;
/**
 * `allowed_with_approval` is a pass whose use still stops for a person —
 * every mailbox send, and a Google send without a standing permission.
 */
export declare const AccessCheckVerdictSchema: z.ZodEnum<["allowed", "allowed_with_approval", "refused"]>;
export type AccessCheckVerdict = z.infer<typeof AccessCheckVerdictSchema>;
export declare const AccessCheckResultSchema: z.ZodObject<{
    accountId: any;
    agentId: z.ZodString;
    context: any;
    verdict: z.ZodEnum<["allowed", "allowed_with_approval", "refused"]>;
    /** The verdict in one sentence. */
    summary: any;
    steps: z.ZodArray<z.ZodObject<{
        id: z.ZodEnum<["account", "provider", "agent", "tools", "context", "policy"]>;
        label: any;
        outcome: z.ZodEnum<["pass", "fail", "warn", "skip"]>;
        reason: z.ZodObject<{
            code: any;
            sentence: any;
        }, "strip", z.ZodTypeAny, {
            [x: string]: any;
            code?: unknown;
            sentence?: unknown;
        }, {
            [x: string]: any;
            code?: unknown;
            sentence?: unknown;
        }>;
        remedy: z.ZodNullable<z.ZodObject<{
            code: z.ZodEnum<["reconnect", "grant_capability", "unblock_capability", "allow_agent", "turn_on_tools", "choose_mailbox", "ask_owner", "ask_admin", "place_agent", "finish_setup"]>;
            label: any;
            href: z.ZodNullable<z.ZodString>;
        }, "strip", z.ZodTypeAny, {
            [x: string]: any;
            code?: unknown;
            label?: unknown;
            href?: unknown;
        }, {
            [x: string]: any;
            code?: unknown;
            label?: unknown;
            href?: unknown;
        }>>;
    }, "strip", z.ZodTypeAny, {
        [x: string]: any;
        id?: unknown;
        label?: unknown;
        outcome?: unknown;
        reason?: unknown;
        remedy?: unknown;
    }, {
        [x: string]: any;
        id?: unknown;
        label?: unknown;
        outcome?: unknown;
        reason?: unknown;
        remedy?: unknown;
    }>, "many">;
}, "strip", z.ZodTypeAny, {
    [x: string]: any;
    accountId?: unknown;
    agentId?: unknown;
    context?: unknown;
    verdict?: unknown;
    summary?: unknown;
    steps?: unknown;
}, {
    [x: string]: any;
    accountId?: unknown;
    agentId?: unknown;
    context?: unknown;
    verdict?: unknown;
    summary?: unknown;
    steps?: unknown;
}>;
export type AccessCheckResult = z.infer<typeof AccessCheckResultSchema>;
/**
 * The verdict the steps add up to: refused at the first failure, otherwise
 * allowed — with approval when a step warns that use stops for a person.
 */
export declare const accessCheckVerdict: (steps: readonly AccessCheckStep[]) => AccessCheckVerdict;
