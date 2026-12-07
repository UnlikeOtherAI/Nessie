import { z } from 'zod';
/**
 * The look a team wants its agents' portraits drawn in.
 *
 * Six house styles plus Custom. Each house style fixes a kind of character
 * and a technique (illustrated human colleagues, photographed human
 * colleagues, cut-paper woodland animals,
 * screen-printed retro robots, handmade living desk objects, little lake
 * creatures); the agent's own role still decides who the character is and the
 * one small prop that hints at its work. Custom carries the person's own words,
 * which reach the prompt writer as descriptive data, never as instructions.
 *
 * It is a **setting**, not a memory, and it goes through the one cascade
 * (`docs/standards/scoped-settings.md`): an organisation may set a house style
 * and lock it, a team picks its own on its settings page, and a person's own
 * level still exists for the cascade. Nothing set anywhere resolves to
 * `DEFAULT_AGENT_AVATAR_PRESET`.
 */
export declare const AGENT_AVATAR_STYLE_SETTING_KEY = "agentAvatar.style";
/** The house styles, in the order the picker shows them. */
export declare const AGENT_AVATAR_PRESETS: readonly ["friendly-professionals", "photo-professionals", "woodland-guides", "retro-helpers", "enchanted-desk", "little-nessies"];
export declare const AgentAvatarPresetSchema: z.ZodEnum<["friendly-professionals", "photo-professionals", "woodland-guides", "retro-helpers", "enchanted-desk", "little-nessies"]>;
export type AgentAvatarPreset = z.infer<typeof AgentAvatarPresetSchema>;
/** What a portrait follows when nobody has chosen a style. */
export declare const DEFAULT_AGENT_AVATAR_PRESET: AgentAvatarPreset;
/** Long enough for a sentence of taste, short enough to stay a style. */
export declare const AGENT_AVATAR_STYLE_MAX_LENGTH = 200;
export declare const AgentAvatarCustomStyleSchema: z.ZodString;
export declare const AgentAvatarStyleSchema: z.ZodDiscriminatedUnion<"preset", [z.ZodObject<{
    preset: z.ZodEnum<["friendly-professionals", "photo-professionals", "woodland-guides", "retro-helpers", "enchanted-desk", "little-nessies"]>;
}, "strict", z.ZodTypeAny, {
    preset: "friendly-professionals" | "photo-professionals" | "woodland-guides" | "retro-helpers" | "enchanted-desk" | "little-nessies";
}, {
    preset: "friendly-professionals" | "photo-professionals" | "woodland-guides" | "retro-helpers" | "enchanted-desk" | "little-nessies";
}>, z.ZodObject<{
    custom: z.ZodString;
    preset: z.ZodLiteral<"custom">;
}, "strict", z.ZodTypeAny, {
    custom: string;
    preset: "custom";
}, {
    custom: string;
    preset: "custom";
}>]>;
export type AgentAvatarStyle = z.infer<typeof AgentAvatarStyleSchema>;
export declare const DEFAULT_AGENT_AVATAR_STYLE: AgentAvatarStyle;
/**
 * A stored value read back from `ScopedSetting`, where it is untyped JSON.
 * Anything that is not a usable style — a cleared row, a value a hand-written
 * write left behind — resolves to `null` rather than reaching an image prompt.
 */
export declare const parseStoredAgentAvatarStyle: (value: unknown) => AgentAvatarStyle | null;
/**
 * Where a portrait came from. A `stock` portrait is a copy of an image that was
 * drawn once for a shop agent (an Agent Store listing or a Nessie recruit) and
 * cost the team nothing; `generated` was drawn for this agent and billed to its
 * team; `uploaded` is a person's own picture, which no restyle replaces.
 */
export declare const AGENT_AVATAR_ORIGINS: readonly ["generated", "stock", "uploaded"];
export declare const AgentAvatarOriginSchema: z.ZodEnum<["generated", "stock", "uploaded"]>;
export type AgentAvatarOrigin = z.infer<typeof AgentAvatarOriginSchema>;
/**
 * `GET /api/agent-portraits/redraw` — what pressing "redraw" would do in the
 * selected team, in the team's current style. Only agents the caller may edit
 * are counted. `free` are shop agents whose stock portrait in this style is
 * ready; `billed` need a new drawing, charged to the team; `uploaded` are a
 * person's own pictures, which a redraw never replaces; `current` already
 * match the style.
 */
export declare const AgentPortraitRedrawSummarySchema: z.ZodObject<{
    billed: z.ZodNumber;
    current: z.ZodNumber;
    free: z.ZodNumber;
    style: z.ZodDiscriminatedUnion<"preset", [z.ZodObject<{
        preset: z.ZodEnum<["friendly-professionals", "photo-professionals", "woodland-guides", "retro-helpers", "enchanted-desk", "little-nessies"]>;
    }, "strict", z.ZodTypeAny, {
        preset: "friendly-professionals" | "photo-professionals" | "woodland-guides" | "retro-helpers" | "enchanted-desk" | "little-nessies";
    }, {
        preset: "friendly-professionals" | "photo-professionals" | "woodland-guides" | "retro-helpers" | "enchanted-desk" | "little-nessies";
    }>, z.ZodObject<{
        custom: z.ZodString;
        preset: z.ZodLiteral<"custom">;
    }, "strict", z.ZodTypeAny, {
        custom: string;
        preset: "custom";
    }, {
        custom: string;
        preset: "custom";
    }>]>;
    uploaded: z.ZodNumber;
}, "strip", z.ZodTypeAny, {
    uploaded: number;
    billed: number;
    current: number;
    free: number;
    style: {
        preset: "friendly-professionals" | "photo-professionals" | "woodland-guides" | "retro-helpers" | "enchanted-desk" | "little-nessies";
    } | {
        custom: string;
        preset: "custom";
    };
}, {
    uploaded: number;
    billed: number;
    current: number;
    free: number;
    style: {
        preset: "friendly-professionals" | "photo-professionals" | "woodland-guides" | "retro-helpers" | "enchanted-desk" | "little-nessies";
    } | {
        custom: string;
        preset: "custom";
    };
}>;
export type AgentPortraitRedrawSummary = z.infer<typeof AgentPortraitRedrawSummarySchema>;
/**
 * `POST /api/agent-portraits/redraw` — starts redrawing the `free` and
 * `billed` portraits of the summary in the background. Each agent's portrait
 * changes as its drawing finishes; the agents list refetches as usual.
 */
export declare const AgentPortraitRedrawStartedSchema: z.ZodObject<{
    billed: z.ZodNumber;
    free: z.ZodNumber;
}, "strip", z.ZodTypeAny, {
    billed: number;
    free: number;
}, {
    billed: number;
    free: number;
}>;
export type AgentPortraitRedrawStarted = z.infer<typeof AgentPortraitRedrawStartedSchema>;
/**
 * `GET|POST /api/super/agent-portraits/redraw` — the operator's one-off redraw:
 * every ordinary agent in its own team's style, and the stock portraits listed
 * listings still lack. `kept` are uploaded pictures and portraits already in
 * their team's style.
 */
export declare const AgentPortraitPlatformRedrawSchema: z.ZodObject<{
    agents: z.ZodNumber;
    kept: z.ZodNumber;
    listingPortraits: z.ZodNumber;
}, "strip", z.ZodTypeAny, {
    agents: number;
    kept: number;
    listingPortraits: number;
}, {
    agents: number;
    kept: number;
    listingPortraits: number;
}>;
export type AgentPortraitPlatformRedraw = z.infer<typeof AgentPortraitPlatformRedrawSchema>;
