import { z } from 'zod';
export declare const AGENT_PORTRAIT_CARD_TOOL = "agent_portrait_offer";
export declare const AGENT_PORTRAIT_CARD_STYLES: readonly ["photo", "illustrated", "character", "abstract"];
export declare const AgentPortraitCardStyleSchema: z.ZodEnum<["photo", "illustrated", "character", "abstract", "house"]>;
export type AgentPortraitCardStyle = z.infer<typeof AgentPortraitCardStyleSchema>;
export declare const AGENT_PORTRAIT_GENDERS: readonly ["woman", "man", "nonBinary"];
export declare const AGENT_PORTRAIT_HAIR_COLOURS: readonly ["black", "darkBrown", "lightBrown", "blond", "auburn", "red", "grey", "white", "noHair", "other"];
export declare const AGENT_PORTRAIT_SKIN_COLOURS: readonly ["veryLight", "light", "lightMedium", "medium", "mediumDark", "dark", "deep"];
export declare const AgentPortraitAppearanceSchema: z.ZodObject<{
    gender: z.ZodOptional<z.ZodEnum<["woman", "man", "nonBinary"]>>;
    hairColour: z.ZodOptional<z.ZodEnum<["black", "darkBrown", "lightBrown", "blond", "auburn", "red", "grey", "white", "noHair", "other"]>>;
    skinColour: z.ZodOptional<z.ZodEnum<["veryLight", "light", "lightMedium", "medium", "mediumDark", "dark", "deep"]>>;
}, "strict", z.ZodTypeAny, {
    gender?: "woman" | "man" | "nonBinary" | undefined;
    hairColour?: "black" | "darkBrown" | "lightBrown" | "blond" | "auburn" | "red" | "grey" | "white" | "noHair" | "other" | undefined;
    skinColour?: "medium" | "deep" | "veryLight" | "light" | "lightMedium" | "mediumDark" | "dark" | undefined;
}, {
    gender?: "woman" | "man" | "nonBinary" | undefined;
    hairColour?: "black" | "darkBrown" | "lightBrown" | "blond" | "auburn" | "red" | "grey" | "white" | "noHair" | "other" | undefined;
    skinColour?: "medium" | "deep" | "veryLight" | "light" | "lightMedium" | "mediumDark" | "dark" | undefined;
}>;
export type AgentPortraitAppearance = z.infer<typeof AgentPortraitAppearanceSchema>;
export declare const AgentPortraitCardValuesSchema: z.ZodDiscriminatedUnion<"portraitStyle", [z.ZodObject<{
    gender: z.ZodOptional<z.ZodEnum<["woman", "man", "nonBinary"]>>;
    hairColour: z.ZodOptional<z.ZodEnum<["black", "darkBrown", "lightBrown", "blond", "auburn", "red", "grey", "white", "noHair", "other"]>>;
    skinColour: z.ZodOptional<z.ZodEnum<["veryLight", "light", "lightMedium", "medium", "mediumDark", "dark", "deep"]>>;
} & {
    portraitStyle: z.ZodLiteral<"photo">;
    details: z.ZodOptional<z.ZodString>;
}, "strict", z.ZodTypeAny, {
    portraitStyle: "photo";
    gender?: "woman" | "man" | "nonBinary" | undefined;
    hairColour?: "black" | "darkBrown" | "lightBrown" | "blond" | "auburn" | "red" | "grey" | "white" | "noHair" | "other" | undefined;
    skinColour?: "medium" | "deep" | "veryLight" | "light" | "lightMedium" | "mediumDark" | "dark" | undefined;
    details?: string | undefined;
}, {
    portraitStyle: "photo";
    gender?: "woman" | "man" | "nonBinary" | undefined;
    hairColour?: "black" | "darkBrown" | "lightBrown" | "blond" | "auburn" | "red" | "grey" | "white" | "noHair" | "other" | undefined;
    skinColour?: "medium" | "deep" | "veryLight" | "light" | "lightMedium" | "mediumDark" | "dark" | undefined;
    details?: string | undefined;
}>, z.ZodObject<{
    gender: z.ZodOptional<z.ZodEnum<["woman", "man", "nonBinary"]>>;
    hairColour: z.ZodOptional<z.ZodEnum<["black", "darkBrown", "lightBrown", "blond", "auburn", "red", "grey", "white", "noHair", "other"]>>;
    skinColour: z.ZodOptional<z.ZodEnum<["veryLight", "light", "lightMedium", "medium", "mediumDark", "dark", "deep"]>>;
} & {
    portraitStyle: z.ZodLiteral<"illustrated">;
    details: z.ZodOptional<z.ZodString>;
}, "strict", z.ZodTypeAny, {
    portraitStyle: "illustrated";
    gender?: "woman" | "man" | "nonBinary" | undefined;
    hairColour?: "black" | "darkBrown" | "lightBrown" | "blond" | "auburn" | "red" | "grey" | "white" | "noHair" | "other" | undefined;
    skinColour?: "medium" | "deep" | "veryLight" | "light" | "lightMedium" | "mediumDark" | "dark" | undefined;
    details?: string | undefined;
}, {
    portraitStyle: "illustrated";
    gender?: "woman" | "man" | "nonBinary" | undefined;
    hairColour?: "black" | "darkBrown" | "lightBrown" | "blond" | "auburn" | "red" | "grey" | "white" | "noHair" | "other" | undefined;
    skinColour?: "medium" | "deep" | "veryLight" | "light" | "lightMedium" | "mediumDark" | "dark" | undefined;
    details?: string | undefined;
}>, z.ZodObject<{
    portraitStyle: z.ZodLiteral<"character">;
    character: z.ZodOptional<z.ZodString>;
}, "strict", z.ZodTypeAny, {
    portraitStyle: "character";
    character?: string | undefined;
}, {
    portraitStyle: "character";
    character?: string | undefined;
}>, z.ZodObject<{
    portraitStyle: z.ZodLiteral<"abstract">;
}, "strict", z.ZodTypeAny, {
    portraitStyle: "abstract";
}, {
    portraitStyle: "abstract";
}>, z.ZodObject<{
    portraitStyle: z.ZodLiteral<"house">;
}, "strict", z.ZodTypeAny, {
    portraitStyle: "house";
}, {
    portraitStyle: "house";
}>]>;
export type AgentPortraitCardValues = z.infer<typeof AgentPortraitCardValuesSchema>;
export declare const AgentPortraitBlockSchema: z.ZodObject<{
    type: z.ZodLiteral<"portrait">;
    styles: z.ZodArray<z.ZodEnum<["photo", "illustrated", "character", "abstract", "house"]>, "many">;
    locked: z.ZodBoolean;
}, "strict", z.ZodTypeAny, {
    type: "portrait";
    locked: boolean;
    styles: ("photo" | "illustrated" | "character" | "abstract" | "house")[];
}, {
    type: "portrait";
    locked: boolean;
    styles: ("photo" | "illustrated" | "character" | "abstract" | "house")[];
}>;
export declare const AgentPortraitCardOutcomeSchema: z.ZodEnum<["pending", "saved", "default", "failed", "superseded"]>;
export type AgentPortraitCardOutcome = z.infer<typeof AgentPortraitCardOutcomeSchema>;
/** Server-owned binding. The card's answers never supply a target or a style lock. */
export declare const AgentPortraitCardRequestSchema: z.ZodObject<{
    targetAgentId: z.ZodString;
    targetName: z.ZodString;
    personal: z.ZodBoolean;
    self: z.ZodBoolean;
    teamId: z.ZodString;
    lockedStyle: z.ZodOptional<z.ZodDiscriminatedUnion<"preset", [z.ZodObject<{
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
    }>]>>;
    outcome: z.ZodOptional<z.ZodEnum<["pending", "saved", "default", "failed", "superseded"]>>;
    started: z.ZodOptional<z.ZodBoolean>;
    previousAttachmentId: z.ZodOptional<z.ZodNullable<z.ZodString>>;
}, "strict", z.ZodTypeAny, {
    teamId: string;
    targetAgentId: string;
    targetName: string;
    personal: boolean;
    self: boolean;
    outcome?: "pending" | "failed" | "saved" | "default" | "superseded" | undefined;
    lockedStyle?: {
        preset: "friendly-professionals" | "photo-professionals" | "woodland-guides" | "retro-helpers" | "enchanted-desk" | "little-nessies";
    } | {
        custom: string;
        preset: "custom";
    } | undefined;
    started?: boolean | undefined;
    previousAttachmentId?: string | null | undefined;
}, {
    teamId: string;
    targetAgentId: string;
    targetName: string;
    personal: boolean;
    self: boolean;
    outcome?: "pending" | "failed" | "saved" | "default" | "superseded" | undefined;
    lockedStyle?: {
        preset: "friendly-professionals" | "photo-professionals" | "woodland-guides" | "retro-helpers" | "enchanted-desk" | "little-nessies";
    } | {
        custom: string;
        preset: "custom";
    } | undefined;
    started?: boolean | undefined;
    previousAttachmentId?: string | null | undefined;
}>;
export type AgentPortraitCardRequest = z.infer<typeof AgentPortraitCardRequestSchema>;
export declare const AgentPortraitOfferInputSchema: z.ZodObject<{
    agentId: z.ZodOptional<z.ZodString>;
}, "strict", z.ZodTypeAny, {
    agentId?: string | undefined;
}, {
    agentId?: string | undefined;
}>;
export declare const portraitCardJobKey: (cardId: string) => string;
