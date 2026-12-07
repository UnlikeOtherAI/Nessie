import { z } from 'zod';
export declare const MAX_CHANNEL_DECISION_POLICY_BYTES = 16000;
/** Stored channel policy and the shared REST/assistant write contract. */
export declare const ChannelDecisionPolicySchema: z.ZodEffects<z.ZodObject<{
    version: z.ZodLiteral<1>;
    enabled: z.ZodBoolean;
    instructions: z.ZodString;
    minimumProbability: z.ZodNumber;
    reactions: z.ZodArray<z.ZodObject<{
        emoji: z.ZodEffects<z.ZodEffects<z.ZodString, string, string>, string, string>;
        description: z.ZodString;
    }, "strict", z.ZodTypeAny, {
        description: string;
        emoji: string;
    }, {
        description: string;
        emoji: string;
    }>, "many">;
    questions: z.ZodArray<z.ZodEffects<z.ZodObject<{
        id: z.ZodString;
        instructions: z.ZodString;
        options: z.ZodArray<z.ZodObject<{
            id: z.ZodString;
            description: z.ZodString;
            followUp: z.ZodOptional<z.ZodObject<{
                agentId: z.ZodString;
                principalUserId: z.ZodOptional<z.ZodString>;
                instructions: z.ZodString;
            }, "strict", z.ZodTypeAny, {
                agentId: string;
                instructions: string;
                principalUserId?: string | undefined;
            }, {
                agentId: string;
                instructions: string;
                principalUserId?: string | undefined;
            }>>;
        }, "strict", z.ZodTypeAny, {
            id: string;
            description: string;
            followUp?: {
                agentId: string;
                instructions: string;
                principalUserId?: string | undefined;
            } | undefined;
        }, {
            id: string;
            description: string;
            followUp?: {
                agentId: string;
                instructions: string;
                principalUserId?: string | undefined;
            } | undefined;
        }>, "many">;
    }, "strict", z.ZodTypeAny, {
        options: {
            id: string;
            description: string;
            followUp?: {
                agentId: string;
                instructions: string;
                principalUserId?: string | undefined;
            } | undefined;
        }[];
        id: string;
        instructions: string;
    }, {
        options: {
            id: string;
            description: string;
            followUp?: {
                agentId: string;
                instructions: string;
                principalUserId?: string | undefined;
            } | undefined;
        }[];
        id: string;
        instructions: string;
    }>, {
        options: {
            id: string;
            description: string;
            followUp?: {
                agentId: string;
                instructions: string;
                principalUserId?: string | undefined;
            } | undefined;
        }[];
        id: string;
        instructions: string;
    }, {
        options: {
            id: string;
            description: string;
            followUp?: {
                agentId: string;
                instructions: string;
                principalUserId?: string | undefined;
            } | undefined;
        }[];
        id: string;
        instructions: string;
    }>, "many">;
}, "strict", z.ZodTypeAny, {
    instructions: string;
    version: 1;
    enabled: boolean;
    minimumProbability: number;
    reactions: {
        description: string;
        emoji: string;
    }[];
    questions: {
        options: {
            id: string;
            description: string;
            followUp?: {
                agentId: string;
                instructions: string;
                principalUserId?: string | undefined;
            } | undefined;
        }[];
        id: string;
        instructions: string;
    }[];
}, {
    instructions: string;
    version: 1;
    enabled: boolean;
    minimumProbability: number;
    reactions: {
        description: string;
        emoji: string;
    }[];
    questions: {
        options: {
            id: string;
            description: string;
            followUp?: {
                agentId: string;
                instructions: string;
                principalUserId?: string | undefined;
            } | undefined;
        }[];
        id: string;
        instructions: string;
    }[];
}>, {
    instructions: string;
    version: 1;
    enabled: boolean;
    minimumProbability: number;
    reactions: {
        description: string;
        emoji: string;
    }[];
    questions: {
        options: {
            id: string;
            description: string;
            followUp?: {
                agentId: string;
                instructions: string;
                principalUserId?: string | undefined;
            } | undefined;
        }[];
        id: string;
        instructions: string;
    }[];
}, {
    instructions: string;
    version: 1;
    enabled: boolean;
    minimumProbability: number;
    reactions: {
        description: string;
        emoji: string;
    }[];
    questions: {
        options: {
            id: string;
            description: string;
            followUp?: {
                agentId: string;
                instructions: string;
                principalUserId?: string | undefined;
            } | undefined;
        }[];
        id: string;
        instructions: string;
    }[];
}>;
export type ChannelDecisionPolicy = z.infer<typeof ChannelDecisionPolicySchema>;
export declare const DEFAULT_CHANNEL_DECISION_POLICY: ChannelDecisionPolicy;
