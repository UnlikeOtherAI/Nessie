/**
 * Bounds two card modules share. They live apart from `agent-card.ts` because
 * the press body (`agent-card-message-schema.ts`) needs them too, and that
 * module is one `agent-card.ts` already imports.
 */
/** The normal input limit; a textarea must opt into a larger bounded value. */
export declare const AGENT_CARD_DEFAULT_INPUT_MAX_CHARS = 500;
/** Email-sized text is allowed only when the card declares its own bound. */
export declare const AGENT_CARD_MAX_INPUT_CHARS = 100000;
