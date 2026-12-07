import { z } from 'zod';
/**
 * A question with listed answers.
 *
 * A `select` input is a dropdown: it hides the options a person is choosing
 * between, takes two presses, and holds one value. A choice shows every
 * option, takes one or several, and — unless the agent turns it off — lets the
 * person type an answer the agent did not think of.
 *
 * Design: docs/plans/2026-10-05-finance-agent/answer-cards-and-steering.md
 */
export declare const AGENT_CARD_MIN_CHOICE_OPTIONS = 2;
/** Past twelve it is a list to search, not a question to answer. */
export declare const AGENT_CARD_MAX_CHOICE_OPTIONS = 12;
export declare const AGENT_CARD_CHOICE_VALUE_MAX_CHARS = 120;
/** The person's own words for a choice that allows them. */
export declare const AGENT_CARD_OWN_ANSWER_MAX_CHARS = 500;
export declare const AgentCardChoiceModeSchema: z.ZodEnum<["single", "multiple"]>;
export type AgentCardChoiceMode = z.infer<typeof AgentCardChoiceModeSchema>;
export declare const AgentCardChoiceOptionSchema: z.ZodObject<{
    value: z.ZodString;
    label: z.ZodString;
    /** One line under the label: what choosing this means. */
    description: z.ZodOptional<z.ZodString>;
}, "strict", z.ZodTypeAny, {
    value: string;
    label: string;
    description?: string | undefined;
}, {
    value: string;
    label: string;
    description?: string | undefined;
}>;
export type AgentCardChoiceOption = z.infer<typeof AgentCardChoiceOptionSchema>;
export declare const AgentCardChoiceBlockSchema: z.ZodEffects<z.ZodObject<{
    type: z.ZodLiteral<"choice">;
    key: z.ZodString;
    /** The question, as a person would be asked it. */
    label: z.ZodString;
    mode: z.ZodEnum<["single", "multiple"]>;
    options: z.ZodArray<z.ZodObject<{
        value: z.ZodString;
        label: z.ZodString;
        /** One line under the label: what choosing this means. */
        description: z.ZodOptional<z.ZodString>;
    }, "strict", z.ZodTypeAny, {
        value: string;
        label: string;
        description?: string | undefined;
    }, {
        value: string;
        label: string;
        description?: string | undefined;
    }>, "many">;
    /** "Type your own answer". On unless the agent turns it off. */
    allowOwnAnswer: z.ZodOptional<z.ZodBoolean>;
}, "strict", z.ZodTypeAny, {
    options: {
        value: string;
        label: string;
        description?: string | undefined;
    }[];
    type: "choice";
    label: string;
    key: string;
    mode: "single" | "multiple";
    allowOwnAnswer?: boolean | undefined;
}, {
    options: {
        value: string;
        label: string;
        description?: string | undefined;
    }[];
    type: "choice";
    label: string;
    key: string;
    mode: "single" | "multiple";
    allowOwnAnswer?: boolean | undefined;
}>, {
    options: {
        value: string;
        label: string;
        description?: string | undefined;
    }[];
    type: "choice";
    label: string;
    key: string;
    mode: "single" | "multiple";
    allowOwnAnswer?: boolean | undefined;
}, {
    options: {
        value: string;
        label: string;
        description?: string | undefined;
    }[];
    type: "choice";
    label: string;
    key: string;
    mode: "single" | "multiple";
    allowOwnAnswer?: boolean | undefined;
}>;
export type AgentCardChoiceBlock = z.infer<typeof AgentCardChoiceBlockSchema>;
/** A multiple choice's answer: option values only, never the person's own words. */
export declare const AgentCardChoiceValuesSchema: z.ZodArray<z.ZodString, "many">;
/**
 * Key → the person's own words, for a choice that allows them. Kept apart from
 * `values` so that what somebody typed is never taken for an option's value.
 */
export declare const AgentCardOwnAnswersSchema: z.ZodRecord<z.ZodString, z.ZodString>;
export type AgentCardOwnAnswers = z.infer<typeof AgentCardOwnAnswersSchema>;
export declare const choiceAllowsOwnAnswer: (block: {
    allowOwnAnswer?: boolean | undefined;
}) => boolean;
/**
 * The card's only field is one single choice, so pressing an option answers
 * the card. Decided from the card's structure alone: it is a rendering rule,
 * not a second press path, and the server never needs to know.
 */
export declare const findQuickAnswerChoice: <Block extends {
    type: string;
}>(blocks: readonly Block[]) => Extract<Block, {
    type: "choice";
}> | null;
/** A, B, C … for an option's position; a person may answer with the letter. */
export declare const choiceOptionLetter: (index: number) => string;
