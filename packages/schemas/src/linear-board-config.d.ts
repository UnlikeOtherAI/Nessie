import { z } from 'zod';
/** Product board routing; the provider's team remains the only import container. */
export declare const LinearBoardConfigSchema: z.ZodEffects<z.ZodObject<{
    aggregateBoardId: z.ZodString;
    fallback: z.ZodObject<{
        projectId: z.ZodString;
        boardId: z.ZodString;
    }, "strict", z.ZodTypeAny, {
        projectId: string;
        boardId: string;
    }, {
        projectId: string;
        boardId: string;
    }>;
    projectIds: any;
    projectRoutes: z.ZodArray<z.ZodObject<{
        projectId: z.ZodString;
        boardId: z.ZodString;
    } & {
        externalProjectId: any;
        externalProjectName: z.ZodString;
        archived: z.ZodBoolean;
    }, "strict", z.ZodTypeAny, {
        [x: string]: any;
        projectId?: unknown;
        boardId?: unknown;
        externalProjectId?: unknown;
        externalProjectName?: unknown;
        archived?: unknown;
    }, {
        [x: string]: any;
        projectId?: unknown;
        boardId?: unknown;
        externalProjectId?: unknown;
        externalProjectName?: unknown;
        archived?: unknown;
    }>, "many">;
}, "strict", z.ZodTypeAny, {
    [x: string]: any;
    aggregateBoardId?: unknown;
    fallback?: unknown;
    projectIds?: unknown;
    projectRoutes?: unknown;
}, {
    [x: string]: any;
    aggregateBoardId?: unknown;
    fallback?: unknown;
    projectIds?: unknown;
    projectRoutes?: unknown;
}>, {
    [x: string]: any;
    aggregateBoardId?: unknown;
    fallback?: unknown;
    projectIds?: unknown;
    projectRoutes?: unknown;
}, {
    [x: string]: any;
    aggregateBoardId?: unknown;
    fallback?: unknown;
    projectIds?: unknown;
    projectRoutes?: unknown;
}>;
export type LinearBoardConfig = z.infer<typeof LinearBoardConfigSchema>;
export declare const parseLinearBoardConfig: (value: unknown) => LinearBoardConfig | null;
/** Shared by ingestion, private admission and publication; All never supplies authority. */
export declare const linearIssueDestination: (config: LinearBoardConfig, externalProjectId: string | null) => {
    projectId: string;
    boardId: string;
    archived: boolean;
} | null;
export declare const linearIssueRouteMatches: (input: {
    config: LinearBoardConfig;
    externalProjectId: string | null;
    projectId: string | null;
    boardId: string | null;
}) => boolean;
/** A person chooses projects/boards. The provider owns every managed workflow column. */
export declare const PutLinearBoardConfigBodySchema: z.ZodObject<{
    aggregate: z.ZodObject<{
        projectId: z.ZodString;
        boardId: z.ZodNullable<z.ZodString>;
        name: any;
    }, "strict", z.ZodTypeAny, {
        [x: string]: any;
        projectId?: unknown;
        boardId?: unknown;
        name?: unknown;
    }, {
        [x: string]: any;
        projectId?: unknown;
        boardId?: unknown;
        name?: unknown;
    }>;
    fallback: z.ZodObject<{
        projectId: z.ZodString;
        boardId: z.ZodNullable<z.ZodString>;
        name: any;
    }, "strict", z.ZodTypeAny, {
        [x: string]: any;
        projectId?: unknown;
        boardId?: unknown;
        name?: unknown;
    }, {
        [x: string]: any;
        projectId?: unknown;
        boardId?: unknown;
        name?: unknown;
    }>;
    projectIds: any;
    projectRoutes: z.ZodArray<z.ZodObject<{
        projectId: z.ZodString;
        boardId: z.ZodNullable<z.ZodString>;
        name: any;
    } & {
        externalProjectId: any;
    }, "strict", z.ZodTypeAny, {
        [x: string]: any;
        projectId?: unknown;
        boardId?: unknown;
        name?: unknown;
        externalProjectId?: unknown;
    }, {
        [x: string]: any;
        projectId?: unknown;
        boardId?: unknown;
        name?: unknown;
        externalProjectId?: unknown;
    }>, "many">;
}, "strict", z.ZodTypeAny, {
    [x: string]: any;
    aggregate?: unknown;
    fallback?: unknown;
    projectIds?: unknown;
    projectRoutes?: unknown;
}, {
    [x: string]: any;
    aggregate?: unknown;
    fallback?: unknown;
    projectIds?: unknown;
    projectRoutes?: unknown;
}>;
export type PutLinearBoardConfigBody = z.infer<typeof PutLinearBoardConfigBodySchema>;
/** Owner-only setup discovery from the existing connection, never an aggregate reader's metadata. */
export declare const LinearBoardSetupRecordSchema: z.ZodObject<{
    sourceId: z.ZodString;
    configuration: z.ZodNullable<z.ZodEffects<z.ZodObject<{
        aggregateBoardId: z.ZodString;
        fallback: z.ZodObject<{
            projectId: z.ZodString;
            boardId: z.ZodString;
        }, "strict", z.ZodTypeAny, {
            projectId: string;
            boardId: string;
        }, {
            projectId: string;
            boardId: string;
        }>;
        projectIds: any;
        projectRoutes: z.ZodArray<z.ZodObject<{
            projectId: z.ZodString;
            boardId: z.ZodString;
        } & {
            externalProjectId: any;
            externalProjectName: z.ZodString;
            archived: z.ZodBoolean;
        }, "strict", z.ZodTypeAny, {
            [x: string]: any;
            projectId?: unknown;
            boardId?: unknown;
            externalProjectId?: unknown;
            externalProjectName?: unknown;
            archived?: unknown;
        }, {
            [x: string]: any;
            projectId?: unknown;
            boardId?: unknown;
            externalProjectId?: unknown;
            externalProjectName?: unknown;
            archived?: unknown;
        }>, "many">;
    }, "strict", z.ZodTypeAny, {
        [x: string]: any;
        aggregateBoardId?: unknown;
        fallback?: unknown;
        projectIds?: unknown;
        projectRoutes?: unknown;
    }, {
        [x: string]: any;
        aggregateBoardId?: unknown;
        fallback?: unknown;
        projectIds?: unknown;
        projectRoutes?: unknown;
    }>, {
        [x: string]: any;
        aggregateBoardId?: unknown;
        fallback?: unknown;
        projectIds?: unknown;
        projectRoutes?: unknown;
    }, {
        [x: string]: any;
        aggregateBoardId?: unknown;
        fallback?: unknown;
        projectIds?: unknown;
        projectRoutes?: unknown;
    }>>;
    boards: z.ZodArray<z.ZodObject<{
        id: z.ZodString;
        projectId: z.ZodString;
        name: z.ZodString;
    }, "strip", z.ZodTypeAny, {
        id: string;
        name: string;
        projectId: string;
    }, {
        id: string;
        name: string;
        projectId: string;
    }>, "many">;
    projects: z.ZodArray<z.ZodObject<{
        id: any;
        name: z.ZodString;
        archived: z.ZodBoolean;
        state: z.ZodOptional<z.ZodString>;
    }, "strip", z.ZodTypeAny, {
        [x: string]: any;
        id?: unknown;
        name?: unknown;
        archived?: unknown;
        state?: unknown;
    }, {
        [x: string]: any;
        id?: unknown;
        name?: unknown;
        archived?: unknown;
        state?: unknown;
    }>, "many">;
    states: z.ZodArray<z.ZodObject<{
        id: any;
        name: z.ZodString;
    }, "strip", z.ZodTypeAny, {
        [x: string]: any;
        id?: unknown;
        name?: unknown;
    }, {
        [x: string]: any;
        id?: unknown;
        name?: unknown;
    }>, "many">;
}, "strict", z.ZodTypeAny, {
    projects: {
        [x: string]: any;
        id?: unknown;
        name?: unknown;
        archived?: unknown;
        state?: unknown;
    }[];
    sourceId: string;
    configuration: {
        [x: string]: any;
        aggregateBoardId?: unknown;
        fallback?: unknown;
        projectIds?: unknown;
        projectRoutes?: unknown;
    } | null;
    boards: {
        id: string;
        name: string;
        projectId: string;
    }[];
    states: {
        [x: string]: any;
        id?: unknown;
        name?: unknown;
    }[];
}, {
    projects: {
        [x: string]: any;
        id?: unknown;
        name?: unknown;
        archived?: unknown;
        state?: unknown;
    }[];
    sourceId: string;
    configuration: {
        [x: string]: any;
        aggregateBoardId?: unknown;
        fallback?: unknown;
        projectIds?: unknown;
        projectRoutes?: unknown;
    } | null;
    boards: {
        id: string;
        name: string;
        projectId: string;
    }[];
    states: {
        [x: string]: any;
        id?: unknown;
        name?: unknown;
    }[];
}>;
export type LinearBoardSetupRecord = z.infer<typeof LinearBoardSetupRecordSchema>;
