import { z } from 'zod';
import { AgentAvatarStyleSchema } from './agent-avatar-style.js';
export const AGENT_PORTRAIT_CARD_TOOL = 'agent_portrait_offer';
export const AGENT_PORTRAIT_CARD_STYLES = ['photo', 'illustrated', 'character', 'abstract'];
export const AgentPortraitCardStyleSchema = z.enum([...AGENT_PORTRAIT_CARD_STYLES, 'house']);
export const AGENT_PORTRAIT_GENDERS = ['woman', 'man', 'nonBinary'];
export const AGENT_PORTRAIT_HAIR_COLOURS = [
    'black', 'darkBrown', 'lightBrown', 'blond', 'auburn', 'red', 'grey', 'white', 'noHair', 'other',
];
export const AGENT_PORTRAIT_SKIN_COLOURS = [
    'veryLight', 'light', 'lightMedium', 'medium', 'mediumDark', 'dark', 'deep',
];
export const AgentPortraitAppearanceSchema = z.object({
    gender: z.enum(AGENT_PORTRAIT_GENDERS).optional(),
    hairColour: z.enum(AGENT_PORTRAIT_HAIR_COLOURS).optional(),
    skinColour: z.enum(AGENT_PORTRAIT_SKIN_COLOURS).optional(),
}).strict();
const details = z.string().trim().min(1).max(300).optional();
export const AgentPortraitCardValuesSchema = z.discriminatedUnion('portraitStyle', [
    AgentPortraitAppearanceSchema.extend({ portraitStyle: z.literal('photo'), details }),
    AgentPortraitAppearanceSchema.extend({ portraitStyle: z.literal('illustrated'), details }),
    z.object({ portraitStyle: z.literal('character'), character: z.string().trim().min(1).max(120).optional() }).strict(),
    z.object({ portraitStyle: z.literal('abstract') }).strict(),
    z.object({ portraitStyle: z.literal('house') }).strict(),
]);
export const AgentPortraitBlockSchema = z.object({
    type: z.literal('portrait'),
    styles: z.array(AgentPortraitCardStyleSchema).min(1).max(4),
    locked: z.boolean(),
}).strict();
export const AgentPortraitCardOutcomeSchema = z.enum(['pending', 'saved', 'default', 'failed', 'superseded']);
/** Server-owned binding. The card's answers never supply a target or a style lock. */
export const AgentPortraitCardRequestSchema = z.object({
    targetAgentId: z.string().uuid(),
    targetName: z.string().min(1),
    personal: z.boolean(),
    self: z.boolean(),
    teamId: z.string().uuid(),
    lockedStyle: AgentAvatarStyleSchema.optional(),
    outcome: AgentPortraitCardOutcomeSchema.optional(),
    started: z.boolean().optional(),
    previousAttachmentId: z.string().uuid().nullable().optional(),
}).strict();
export const AgentPortraitOfferInputSchema = z.object({ agentId: z.string().uuid().optional() }).strict();
export const portraitCardJobKey = (cardId) => `agent-portrait-card:${cardId}`;
