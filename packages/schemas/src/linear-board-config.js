import { z } from 'zod';
import { NonEmptyStringSchema } from '@nessie/executor-protocol/schema-primitives';
const destination = z.object({ projectId: z.string().uuid(), boardId: z.string().uuid() }).strict();
/** Product board routing; the provider's team remains the only import container. */
export const LinearBoardConfigSchema = z.object({
    aggregateBoardId: z.string().uuid(),
    fallback: destination,
    projectIds: NonEmptyStringSchema.array().min(1).nullable(),
    projectRoutes: destination.extend({ externalProjectId: NonEmptyStringSchema,
        externalProjectName: z.string(), archived: z.boolean() }).array(),
}).strict().superRefine((config, ctx) => {
    const projects = new Set();
    const boards = new Set([config.aggregateBoardId, config.fallback.boardId]);
    if (boards.size !== 2)
        ctx.addIssue({ code: 'custom', message: 'All is a display view, never the fallback home.' });
    for (const route of config.projectRoutes) {
        if (projects.has(route.externalProjectId) || boards.has(route.boardId)) {
            ctx.addIssue({ code: 'custom', message: 'Each provider project has its own distinct destination board.' });
        }
        projects.add(route.externalProjectId);
        boards.add(route.boardId);
    }
    if (config.projectIds?.some((id) => !projects.has(id))) {
        ctx.addIssue({ code: 'custom', message: 'Every selected project needs a destination.' });
    }
});
export const parseLinearBoardConfig = (value) => {
    const parsed = LinearBoardConfigSchema.safeParse(value);
    return parsed.success ? parsed.data : null;
};
/** Shared by ingestion, private admission and publication; All never supplies authority. */
export const linearIssueDestination = (config, externalProjectId) => {
    if (config.projectIds && (!externalProjectId || !config.projectIds.includes(externalProjectId)))
        return null;
    const route = config.projectRoutes.find((candidate) => candidate.externalProjectId === externalProjectId);
    return route ?? { ...config.fallback, archived: false };
};
export const linearIssueRouteMatches = (input) => {
    const route = linearIssueDestination(input.config, input.externalProjectId);
    return Boolean(route && route.projectId === input.projectId && route.boardId === input.boardId && !route.archived);
};
const requestedDestination = z.object({ projectId: z.string().uuid(), boardId: z.string().uuid().nullable(),
    name: NonEmptyStringSchema.max(120) }).strict();
/** A person chooses projects/boards. The provider owns every managed workflow column. */
export const PutLinearBoardConfigBodySchema = z.object({
    aggregate: requestedDestination,
    fallback: requestedDestination,
    projectIds: NonEmptyStringSchema.array().min(1).nullable(),
    projectRoutes: requestedDestination.extend({ externalProjectId: NonEmptyStringSchema }).array(),
}).strict();
/** Owner-only setup discovery from the existing connection, never an aggregate reader's metadata. */
export const LinearBoardSetupRecordSchema = z.object({
    sourceId: z.string().uuid(),
    configuration: LinearBoardConfigSchema.nullable(),
    boards: z.object({ id: z.string().uuid(), projectId: z.string().uuid(), name: z.string() }).array(),
    projects: z.object({ id: NonEmptyStringSchema, name: z.string(), archived: z.boolean(),
        state: z.string().optional() }).array(),
    states: z.object({ id: NonEmptyStringSchema, name: z.string() }).array(),
}).strict();
