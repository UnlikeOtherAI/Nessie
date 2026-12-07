import { z } from 'zod';
/** Stable CRM pointers only. Customer values stay with the selected CRM. */
export declare const ClientTaskReferenceSchema: z.ZodObject<{
    provider: z.ZodEnum<["deepcrm", "hubspot"]>;
    teamId: z.ZodString;
    objectId: z.ZodString;
    recordId: z.ZodString;
}, "strict", z.ZodTypeAny, {
    provider: "deepcrm" | "hubspot";
    teamId: string;
    objectId: string;
    recordId: string;
}, {
    provider: "deepcrm" | "hubspot";
    teamId: string;
    objectId: string;
    recordId: string;
}>;
export type ClientTaskReference = z.infer<typeof ClientTaskReferenceSchema>;
export declare const ClientTaskCreateSchema: z.ZodObject<{
    title: z.ZodString;
    detail: z.ZodOptional<z.ZodString>;
    clientReference: z.ZodObject<{
        provider: z.ZodEnum<["deepcrm", "hubspot"]>;
        teamId: z.ZodString;
        objectId: z.ZodString;
        recordId: z.ZodString;
    }, "strict", z.ZodTypeAny, {
        provider: "deepcrm" | "hubspot";
        teamId: string;
        objectId: string;
        recordId: string;
    }, {
        provider: "deepcrm" | "hubspot";
        teamId: string;
        objectId: string;
        recordId: string;
    }>;
    dueDate: z.ZodString;
    remindAt: z.ZodOptional<z.ZodNullable<z.ZodString>>;
    assigneeUserId: z.ZodString;
}, "strict", z.ZodTypeAny, {
    title: string;
    clientReference: {
        provider: "deepcrm" | "hubspot";
        teamId: string;
        objectId: string;
        recordId: string;
    };
    dueDate: string;
    assigneeUserId: string;
    detail?: string | undefined;
    remindAt?: string | null | undefined;
}, {
    title: string;
    clientReference: {
        provider: "deepcrm" | "hubspot";
        teamId: string;
        objectId: string;
        recordId: string;
    };
    dueDate: string;
    assigneeUserId: string;
    detail?: string | undefined;
    remindAt?: string | null | undefined;
}>;
export declare const ClientTaskChangeSchema: z.ZodDiscriminatedUnion<"action", [z.ZodObject<{
    action: z.ZodLiteral<"reschedule">;
    dueDate: z.ZodString;
    remindAt: z.ZodOptional<z.ZodNullable<z.ZodString>>;
    reason: z.ZodOptional<z.ZodString>;
}, "strict", z.ZodTypeAny, {
    action: "reschedule";
    dueDate: string;
    reason?: string | undefined;
    remindAt?: string | null | undefined;
}, {
    action: "reschedule";
    dueDate: string;
    reason?: string | undefined;
    remindAt?: string | null | undefined;
}>, z.ZodObject<{
    action: z.ZodLiteral<"complete">;
    reason: z.ZodOptional<z.ZodString>;
}, "strict", z.ZodTypeAny, {
    action: "complete";
    reason?: string | undefined;
}, {
    action: "complete";
    reason?: string | undefined;
}>, z.ZodObject<{
    action: z.ZodLiteral<"cancel">;
    reason: z.ZodOptional<z.ZodString>;
}, "strict", z.ZodTypeAny, {
    action: "cancel";
    reason?: string | undefined;
}, {
    action: "cancel";
    reason?: string | undefined;
}>]>;
export declare const ClientTaskQuerySchema: z.ZodObject<any, "strict", any, any, any>;
export declare const ClientTaskSearchSchema: z.ZodObject<{
    query: z.ZodString;
    kind: z.ZodDefault<z.ZodEnum<["business", "person", "location", "record"]>>;
    objectId: z.ZodOptional<z.ZodString>;
    cursor: any;
}, "strict", z.ZodTypeAny, {
    [x: string]: any;
    query?: unknown;
    kind?: unknown;
    objectId?: unknown;
    cursor?: unknown;
}, {
    [x: string]: any;
    query?: unknown;
    kind?: unknown;
    objectId?: unknown;
    cursor?: unknown;
}>;
export declare const ClientTasksAgentActionSchema: z.ZodDiscriminatedUnion<"operation", [z.ZodObject<{
    operation: z.ZodLiteral<"client_task_search">;
    search: z.ZodObject<{
        query: z.ZodString;
        kind: z.ZodDefault<z.ZodEnum<["business", "person", "location", "record"]>>;
        objectId: z.ZodOptional<z.ZodString>;
        cursor: any;
    }, "strict", z.ZodTypeAny, {
        [x: string]: any;
        query?: unknown;
        kind?: unknown;
        objectId?: unknown;
        cursor?: unknown;
    }, {
        [x: string]: any;
        query?: unknown;
        kind?: unknown;
        objectId?: unknown;
        cursor?: unknown;
    }>;
}, "strict", z.ZodTypeAny, {
    operation: "client_task_search";
    search: {
        [x: string]: any;
        query?: unknown;
        kind?: unknown;
        objectId?: unknown;
        cursor?: unknown;
    };
}, {
    operation: "client_task_search";
    search: {
        [x: string]: any;
        query?: unknown;
        kind?: unknown;
        objectId?: unknown;
        cursor?: unknown;
    };
}>, z.ZodObject<{
    operation: z.ZodLiteral<"client_task_read">;
    taskId: z.ZodString;
}, "strict", z.ZodTypeAny, {
    taskId: string;
    operation: "client_task_read";
}, {
    taskId: string;
    operation: "client_task_read";
}>, z.ZodObject<{
    operation: z.ZodLiteral<"client_task_people">;
}, "strict", z.ZodTypeAny, {
    operation: "client_task_people";
}, {
    operation: "client_task_people";
}>, z.ZodObject<{
    operation: z.ZodLiteral<"client_tasks_list">;
    query: z.ZodObject<any, "strict", any, any, any>;
}, "strict", z.ZodTypeAny, {
    [x: string]: any;
    operation?: unknown;
    query?: unknown;
}, {
    [x: string]: any;
    operation?: unknown;
    query?: unknown;
}>, z.ZodObject<{
    operation: z.ZodLiteral<"client_task_create">;
    task: z.ZodObject<{
        title: z.ZodString;
        detail: z.ZodOptional<z.ZodString>;
        clientReference: z.ZodObject<{
            provider: z.ZodEnum<["deepcrm", "hubspot"]>;
            teamId: z.ZodString;
            objectId: z.ZodString;
            recordId: z.ZodString;
        }, "strict", z.ZodTypeAny, {
            provider: "deepcrm" | "hubspot";
            teamId: string;
            objectId: string;
            recordId: string;
        }, {
            provider: "deepcrm" | "hubspot";
            teamId: string;
            objectId: string;
            recordId: string;
        }>;
        dueDate: z.ZodString;
        remindAt: z.ZodOptional<z.ZodNullable<z.ZodString>>;
        assigneeUserId: z.ZodString;
    }, "strict", z.ZodTypeAny, {
        title: string;
        clientReference: {
            provider: "deepcrm" | "hubspot";
            teamId: string;
            objectId: string;
            recordId: string;
        };
        dueDate: string;
        assigneeUserId: string;
        detail?: string | undefined;
        remindAt?: string | null | undefined;
    }, {
        title: string;
        clientReference: {
            provider: "deepcrm" | "hubspot";
            teamId: string;
            objectId: string;
            recordId: string;
        };
        dueDate: string;
        assigneeUserId: string;
        detail?: string | undefined;
        remindAt?: string | null | undefined;
    }>;
    requestId: z.ZodString;
}, "strict", z.ZodTypeAny, {
    requestId: string;
    operation: "client_task_create";
    task: {
        title: string;
        clientReference: {
            provider: "deepcrm" | "hubspot";
            teamId: string;
            objectId: string;
            recordId: string;
        };
        dueDate: string;
        assigneeUserId: string;
        detail?: string | undefined;
        remindAt?: string | null | undefined;
    };
}, {
    requestId: string;
    operation: "client_task_create";
    task: {
        title: string;
        clientReference: {
            provider: "deepcrm" | "hubspot";
            teamId: string;
            objectId: string;
            recordId: string;
        };
        dueDate: string;
        assigneeUserId: string;
        detail?: string | undefined;
        remindAt?: string | null | undefined;
    };
}>, z.ZodObject<{
    operation: z.ZodLiteral<"client_task_change">;
    taskId: z.ZodString;
    change: z.ZodDiscriminatedUnion<"action", [z.ZodObject<{
        action: z.ZodLiteral<"reschedule">;
        dueDate: z.ZodString;
        remindAt: z.ZodOptional<z.ZodNullable<z.ZodString>>;
        reason: z.ZodOptional<z.ZodString>;
    }, "strict", z.ZodTypeAny, {
        action: "reschedule";
        dueDate: string;
        reason?: string | undefined;
        remindAt?: string | null | undefined;
    }, {
        action: "reschedule";
        dueDate: string;
        reason?: string | undefined;
        remindAt?: string | null | undefined;
    }>, z.ZodObject<{
        action: z.ZodLiteral<"complete">;
        reason: z.ZodOptional<z.ZodString>;
    }, "strict", z.ZodTypeAny, {
        action: "complete";
        reason?: string | undefined;
    }, {
        action: "complete";
        reason?: string | undefined;
    }>, z.ZodObject<{
        action: z.ZodLiteral<"cancel">;
        reason: z.ZodOptional<z.ZodString>;
    }, "strict", z.ZodTypeAny, {
        action: "cancel";
        reason?: string | undefined;
    }, {
        action: "cancel";
        reason?: string | undefined;
    }>]>;
}, "strict", z.ZodTypeAny, {
    taskId: string;
    operation: "client_task_change";
    change: {
        action: "reschedule";
        dueDate: string;
        reason?: string | undefined;
        remindAt?: string | null | undefined;
    } | {
        action: "complete";
        reason?: string | undefined;
    } | {
        action: "cancel";
        reason?: string | undefined;
    };
}, {
    taskId: string;
    operation: "client_task_change";
    change: {
        action: "reschedule";
        dueDate: string;
        reason?: string | undefined;
        remindAt?: string | null | undefined;
    } | {
        action: "complete";
        reason?: string | undefined;
    } | {
        action: "cancel";
        reason?: string | undefined;
    };
}>]>;
export declare const CLIENT_TASK_REMINDER_TOPIC = "client-task.reminder";
export declare const ClientTaskReminderJobSchema: z.ZodObject<{
    taskId: z.ZodString;
    generation: z.ZodNumber;
}, "strict", z.ZodTypeAny, {
    taskId: string;
    generation: number;
}, {
    taskId: string;
    generation: number;
}>;
