import { z } from 'zod';
/**
 * The entire durable payload on the assistant message. The card id is an
 * opaque pointer: the spec, mutable status, who may press, and the resolution
 * are all loaded from the authenticated, viewer-scoped presenter — the same
 * discipline `AppSetupCardSchema` follows, and for the same reason (a press
 * must be claimed by a conditional UPDATE on a row, not a JSON mutation).
 */
export declare const AgentCardMessageMetadataSchema: z.ZodObject<{
    agentCard: z.ZodObject<{
        cardId: z.ZodString;
        schemaVersion: z.ZodLiteral<1>;
    }, "strict", z.ZodTypeAny, {
        schemaVersion: 1;
        cardId: string;
    }, {
        schemaVersion: 1;
        cardId: string;
    }>;
}, "strict", z.ZodTypeAny, {
    agentCard: {
        schemaVersion: 1;
        cardId: string;
    };
}, {
    agentCard: {
        schemaVersion: 1;
        cardId: string;
    };
}>;
export type AgentCardMessageMetadata = z.infer<typeof AgentCardMessageMetadataSchema>;
/**
 * Stamped on the *response* message a press creates. Read structurally by the
 * orchestrator to wake the card's agent — never by matching content.
 */
export declare const AgentCardResponseMetadataSchema: z.ZodObject<{
    agentCardResponse: z.ZodObject<{
        cardId: z.ZodString;
        actionKey: z.ZodString;
        schemaVersion: z.ZodLiteral<1>;
    }, "strict", z.ZodTypeAny, {
        schemaVersion: 1;
        cardId: string;
        actionKey: string;
    }, {
        schemaVersion: 1;
        cardId: string;
        actionKey: string;
    }>;
}, "strict", z.ZodTypeAny, {
    agentCardResponse: {
        schemaVersion: 1;
        cardId: string;
        actionKey: string;
    };
}, {
    agentCardResponse: {
        schemaVersion: 1;
        cardId: string;
        actionKey: string;
    };
}>;
export type AgentCardResponseMetadata = z.infer<typeof AgentCardResponseMetadataSchema>;
/**
 * Does this message record a card press? The one predicate for that question —
 * the message-edit service refuses these (a "Deny" edited into "Allow" would
 * lie beside a card that says otherwise) and the admin hides the edit
 * affordance on them, and those two must never disagree.
 *
 * Only the key's presence is structural; the metadata around it is not this
 * predicate's business, so a card response is recognised even when a future
 * key sits beside it and the strict schema above would reject the whole
 * object.
 */
export declare const isAgentCardResponseMessage: (metadata: unknown) => boolean;
/**
 * What a press sends. A string is bounded by the largest any field may
 * declare; each field's own `maxLength` is enforced where the values are
 * validated against the card. A multiple choice sends its option values as an
 * array, and a choice answered in the person's own words sends them in
 * `ownAnswers`, never in `values`.
 */
export declare const AgentCardRespondBodySchema: z.ZodObject<{
    actionKey: z.ZodString;
    values: z.ZodOptional<z.ZodRecord<z.ZodString, z.ZodUnion<[z.ZodString, z.ZodNumber, z.ZodBoolean, z.ZodArray<z.ZodString, "many">]>>>;
    ownAnswers: z.ZodOptional<z.ZodRecord<z.ZodString, z.ZodString>>;
    secrets: z.ZodOptional<z.ZodRecord<z.ZodString, z.ZodString>>;
}, "strict", z.ZodTypeAny, {
    actionKey: string;
    values?: Record<string, string | number | boolean | string[]> | undefined;
    ownAnswers?: Record<string, string> | undefined;
    secrets?: Record<string, string> | undefined;
}, {
    actionKey: string;
    values?: Record<string, string | number | boolean | string[]> | undefined;
    ownAnswers?: Record<string, string> | undefined;
    secrets?: Record<string, string> | undefined;
}>;
export type AgentCardRespondBody = z.infer<typeof AgentCardRespondBodySchema>;
/**
 * What a press answers, to the presser alone.
 *
 * An ordinary card is answered: it resolves and its response message exists.
 * A system-authored executor review card is only pressed: it stays `open`
 * while its change is pending, and each press answers with a confirmation
 * token minted for this presser at that moment — for an access change or a
 * workspace promotion — so the review it opens can confirm. The token lives in
 * this response and in the presser's memory, never in the card row, the
 * message, realtime, an address or a model's context; pressing again mints a
 * new one and the old one dies.
 */
export declare const AgentCardExecutorReviewSchema: z.ZodUnion<[z.ZodObject<{
    accessChangeId: z.ZodString;
    confirmationToken: z.ZodString;
}, "strict", z.ZodTypeAny, {
    accessChangeId: string;
    confirmationToken: string;
}, {
    accessChangeId: string;
    confirmationToken: string;
}>, z.ZodObject<{
    promotionId: z.ZodString;
    confirmationToken: z.ZodString;
}, "strict", z.ZodTypeAny, {
    confirmationToken: string;
    promotionId: string;
}, {
    confirmationToken: string;
    promotionId: string;
}>]>;
export type AgentCardExecutorReview = z.infer<typeof AgentCardExecutorReviewSchema>;
export declare const AgentCardRespondResultSchema: z.ZodDiscriminatedUnion<"status", [z.ZodObject<{
    cardId: z.ZodString;
    status: z.ZodLiteral<"sent">;
}, "strict", z.ZodTypeAny, {
    status: "sent";
    cardId: string;
}, {
    status: "sent";
    cardId: string;
}>, z.ZodObject<{
    cardId: z.ZodString;
    status: z.ZodLiteral<"dismissed">;
}, "strict", z.ZodTypeAny, {
    status: "dismissed";
    cardId: string;
}, {
    status: "dismissed";
    cardId: string;
}>, z.ZodObject<{
    cardId: z.ZodString;
    responseMessageId: z.ZodString;
    status: z.ZodLiteral<"resolved">;
}, "strict", z.ZodTypeAny, {
    status: "resolved";
    cardId: string;
    responseMessageId: string;
}, {
    status: "resolved";
    cardId: string;
    responseMessageId: string;
}>, z.ZodObject<{
    cardId: z.ZodString;
    executorReview: z.ZodUnion<[z.ZodObject<{
        accessChangeId: z.ZodString;
        confirmationToken: z.ZodString;
    }, "strict", z.ZodTypeAny, {
        accessChangeId: string;
        confirmationToken: string;
    }, {
        accessChangeId: string;
        confirmationToken: string;
    }>, z.ZodObject<{
        promotionId: z.ZodString;
        confirmationToken: z.ZodString;
    }, "strict", z.ZodTypeAny, {
        confirmationToken: string;
        promotionId: string;
    }, {
        confirmationToken: string;
        promotionId: string;
    }>]>;
    status: z.ZodLiteral<"open">;
}, "strict", z.ZodTypeAny, {
    status: "open";
    cardId: string;
    executorReview: {
        accessChangeId: string;
        confirmationToken: string;
    } | {
        confirmationToken: string;
        promotionId: string;
    };
}, {
    status: "open";
    cardId: string;
    executorReview: {
        accessChangeId: string;
        confirmationToken: string;
    } | {
        confirmationToken: string;
        promotionId: string;
    };
}>]>;
export type AgentCardRespondResult = z.infer<typeof AgentCardRespondResultSchema>;
