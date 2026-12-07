import { z } from 'zod';
/**
 * Why a team runs where it does:
 * - `organisation_required`: the organisation's switch is on, so every team uses its place;
 * - `organisation_default`: the switch is off and the team has not chosen, so it follows the organisation;
 * - `team`: the team chose its own place.
 */
export declare const ModelResidencySourceSchema: z.ZodEnum<["organisation_required", "organisation_default", "team"]>;
export type ModelResidencySource = z.infer<typeof ModelResidencySourceSchema>;
