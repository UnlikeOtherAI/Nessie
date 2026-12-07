import { z } from 'zod';
/**
 * Shared presentation guidance; machine references remain available to tools.
 *
 * It names the text an agent writes into a tool call for a person to read. The
 * earlier wording ended "use those exact references in tool arguments when
 * required", and an Outbox draft's reason and findings, which are tool
 * arguments a reviewer reads, came out as six UUIDs and a version id.
 */
export declare const AGENT_IDENTIFIER_PRESENTATION_INSTRUCTION: string;
/**
 * How an agent talks to you — one per-agent instruction, two surfaces.
 *
 * The stored value is *text*, never a preset id. The Agent Designer's dropdown
 * writes a preset's wording into an editable field and then gets out of the
 * way: a person who tunes one sentence of "warm and conversational" would
 * otherwise have their edit thrown away by whatever the id resolved to on the
 * next read, and an id could never say "call me Ondra and skip the pleasantries".
 * The presets are a starting point, so they live beside the schema rather than
 * in the form — the same reason `GEMINI_LIVE_VOICES` does.
 *
 * It reaches the model through {@link buildSpeakingStyleBlock} on both surfaces
 * — the typed agent's system prompt (`buildModelPrompt`) and the voice call's
 * system instruction (`buildVoiceSystemInstruction`) — so the two cannot
 * disagree about what a person asked for.
 */
/**
 * Bounded like a paragraph, not like a prompt.
 *
 * A speaking style rides in *every* turn of a live call, where Gemini re-bills
 * the accumulated context each time anyone speaks; the field is for how to
 * talk, and standing instructions have their own, much larger home in the
 * system prompt.
 */
export declare const AGENT_SPEAKING_STYLE_MAX_CHARS = 600;
export declare const AgentSpeakingStyleSchema: z.ZodString;
export declare const AGENT_SPEAKING_STYLE_PRESETS: readonly [{
    readonly id: "warm";
    readonly label: "Warm and conversational";
    readonly text: string;
}, {
    readonly id: "direct";
    readonly label: "Brief and direct";
    readonly text: string;
}, {
    readonly id: "formal";
    readonly label: "Formal and precise";
    readonly text: string;
}, {
    readonly id: "playful";
    readonly label: "Playful";
    readonly text: string;
}, {
    readonly id: "patient";
    readonly label: "Patient and explanatory";
    readonly text: string;
}];
export type AgentSpeakingStylePreset = (typeof AGENT_SPEAKING_STYLE_PRESETS)[number];
/**
 * The prompt block for a stored style, or null when there is none.
 *
 * Same trust tier as the agent's own system prompt — it is written by someone
 * entitled to edit the agent, not read out of a message — so it is stated as an
 * instruction rather than framed as untrusted material.
 */
export declare const buildSpeakingStyleBlock: (style: string | null | undefined) => string | null;
