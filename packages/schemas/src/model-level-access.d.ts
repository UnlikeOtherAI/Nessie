import { z } from 'zod';
import { type AgentModelTier } from './agent-model-tiers.js';
/**
 * Who may choose each model level for an agent: Everyone, Admins only, or No
 * one. The organisation sets it per level (default Everyone); a team may make
 * a level stricter, never looser; the organisation's "Require these settings
 * for every team" switch (the lock on its residency row) makes every team use
 * the organisation's values. The value in force is the stricter of the two.
 *
 * Admins are the organisation's owners and admins and the owners and admins of
 * the agent's team. It governs choosing a level, never who may use an agent;
 * an agent already on a level keeps it, and one on a No one level runs on the
 * nearest offered level until it is offered again.
 *
 * Rule: docs/standards/inference-model-availability.md.
 */
export declare const MODEL_LEVEL_ACCESS: readonly ["everyone", "admins", "no_one"];
export declare const ModelLevelAccessSchema: z.ZodEnum<["everyone", "admins", "no_one"]>;
export type ModelLevelAccess = z.infer<typeof ModelLevelAccessSchema>;
/** The one scoped-setting key (organisation → team), a partial map of tier to access. */
export declare const MODEL_LEVEL_ACCESS_SETTING_KEY = "inference.levelAccess";
export declare const ModelLevelAccessMapSchema: z.ZodRecord<z.ZodEnum<["low", "medium", "high", "xhigh", "max", "ultra"]>, z.ZodEnum<["everyone", "admins", "no_one"]>>;
export type ModelLevelAccessMap = z.infer<typeof ModelLevelAccessMapSchema>;
export type ResolvedModelLevelAccess = Record<AgentModelTier, ModelLevelAccess>;
/** The stricter of two values. */
export declare const stricterLevelAccess: (left: ModelLevelAccess, right: ModelLevelAccess) => ModelLevelAccess;
/** A stored value as a map; anything that does not parse is "chosen nothing". */
export declare const parseModelLevelAccessMap: (value: unknown) => ModelLevelAccessMap;
/**
 * Every tier's value in force: the organisation's, made stricter by the team's
 * unless the organisation requires its own.
 */
export declare const effectiveLevelAccess: (input: {
    organisation: ModelLevelAccessMap;
    team: ModelLevelAccessMap | null;
    required: boolean;
}) => ResolvedModelLevelAccess;
/** Whether a person may choose a level with this access. */
export declare const mayChooseLevel: (access: ModelLevelAccess, isAdmin: boolean) => boolean;
export declare const MODEL_LEVEL_ACCESS_ERROR_CODES: {
    /** A team may only make a level stricter than its organisation. */
    readonly LOOSER_THAN_ORGANISATION: "MODEL_LEVEL_ACCESS_LOOSER_THAN_ORGANISATION";
    /** At least one level must stay open to someone. */
    readonly LAST_LEVEL: "MODEL_LEVEL_ACCESS_LAST_LEVEL";
};
