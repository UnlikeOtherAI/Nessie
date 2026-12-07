import { z } from 'zod';
/**
 * Records the API returns for channels, agents, and triggers.
 *
 * They live here rather than in `api/src/contracts` because the services that
 * produce them (`@nessie/team-admin`) are shared with the worker: the
 * personal assistant creates a channel, an agent, a binding, or a trigger
 * through the very same functions the routes call, so both sides have to agree
 * on the shape those functions return. `api/src/contracts` re-exports them, so
 * routes and admin-facing contracts are unchanged.
 */
export declare const PersonalAssistantPresenceParticipantSchema: z.ZodObject<{
    id: z.ZodString;
    agentId: any;
    principalUserId: any;
    displayName: z.ZodString;
    mentionName: z.ZodString;
    avatarAttachmentId: z.ZodOptional<z.ZodNullable<z.ZodString>>;
    isPersonalAssistant: z.ZodLiteral<true>;
}, "strip", z.ZodTypeAny, {
    [x: string]: any;
    id?: unknown;
    agentId?: unknown;
    principalUserId?: unknown;
    displayName?: unknown;
    mentionName?: unknown;
    avatarAttachmentId?: unknown;
    isPersonalAssistant?: unknown;
}, {
    [x: string]: any;
    id?: unknown;
    agentId?: unknown;
    principalUserId?: unknown;
    displayName?: unknown;
    mentionName?: unknown;
    avatarAttachmentId?: unknown;
    isPersonalAssistant?: unknown;
}>;
export type PersonalAssistantPresenceParticipant = z.infer<typeof PersonalAssistantPresenceParticipantSchema>;
export declare const ChannelRecordSchema: z.ZodEffects<z.ZodObject<{
    /** Integrated conversation: access and lifetime belong to this dashboard. */
    dashboardId: z.ZodOptional<z.ZodNullable<z.ZodString>>;
    /** Clients owns navigation for this internal activity room. */
    clientsEndpointId: z.ZodOptional<z.ZodString>;
    decisionPolicy: z.ZodOptional<z.ZodNullable<z.ZodEffects<z.ZodObject<{
        version: z.ZodLiteral<1>;
        enabled: z.ZodBoolean;
        instructions: z.ZodString;
        minimumProbability: z.ZodNumber;
        reactions: z.ZodArray<z.ZodObject<{
            emoji: z.ZodEffects<z.ZodEffects<z.ZodString, string, string>, string, string>;
            description: z.ZodString;
        }, "strict", z.ZodTypeAny, {
            description: string;
            emoji: string;
        }, {
            description: string;
            emoji: string;
        }>, "many">;
        questions: z.ZodArray<z.ZodEffects<z.ZodObject<{
            id: z.ZodString;
            instructions: z.ZodString;
            options: z.ZodArray<z.ZodObject<{
                id: z.ZodString;
                description: z.ZodString;
                followUp: z.ZodOptional<z.ZodObject<{
                    agentId: z.ZodString;
                    principalUserId: z.ZodOptional<z.ZodString>;
                    instructions: z.ZodString;
                }, "strict", z.ZodTypeAny, {
                    agentId: string;
                    instructions: string;
                    principalUserId?: string | undefined;
                }, {
                    agentId: string;
                    instructions: string;
                    principalUserId?: string | undefined;
                }>>;
            }, "strict", z.ZodTypeAny, {
                id: string;
                description: string;
                followUp?: {
                    agentId: string;
                    instructions: string;
                    principalUserId?: string | undefined;
                } | undefined;
            }, {
                id: string;
                description: string;
                followUp?: {
                    agentId: string;
                    instructions: string;
                    principalUserId?: string | undefined;
                } | undefined;
            }>, "many">;
        }, "strict", z.ZodTypeAny, {
            options: {
                id: string;
                description: string;
                followUp?: {
                    agentId: string;
                    instructions: string;
                    principalUserId?: string | undefined;
                } | undefined;
            }[];
            id: string;
            instructions: string;
        }, {
            options: {
                id: string;
                description: string;
                followUp?: {
                    agentId: string;
                    instructions: string;
                    principalUserId?: string | undefined;
                } | undefined;
            }[];
            id: string;
            instructions: string;
        }>, {
            options: {
                id: string;
                description: string;
                followUp?: {
                    agentId: string;
                    instructions: string;
                    principalUserId?: string | undefined;
                } | undefined;
            }[];
            id: string;
            instructions: string;
        }, {
            options: {
                id: string;
                description: string;
                followUp?: {
                    agentId: string;
                    instructions: string;
                    principalUserId?: string | undefined;
                } | undefined;
            }[];
            id: string;
            instructions: string;
        }>, "many">;
    }, "strict", z.ZodTypeAny, {
        instructions: string;
        version: 1;
        enabled: boolean;
        minimumProbability: number;
        reactions: {
            description: string;
            emoji: string;
        }[];
        questions: {
            options: {
                id: string;
                description: string;
                followUp?: {
                    agentId: string;
                    instructions: string;
                    principalUserId?: string | undefined;
                } | undefined;
            }[];
            id: string;
            instructions: string;
        }[];
    }, {
        instructions: string;
        version: 1;
        enabled: boolean;
        minimumProbability: number;
        reactions: {
            description: string;
            emoji: string;
        }[];
        questions: {
            options: {
                id: string;
                description: string;
                followUp?: {
                    agentId: string;
                    instructions: string;
                    principalUserId?: string | undefined;
                } | undefined;
            }[];
            id: string;
            instructions: string;
        }[];
    }>, {
        instructions: string;
        version: 1;
        enabled: boolean;
        minimumProbability: number;
        reactions: {
            description: string;
            emoji: string;
        }[];
        questions: {
            options: {
                id: string;
                description: string;
                followUp?: {
                    agentId: string;
                    instructions: string;
                    principalUserId?: string | undefined;
                } | undefined;
            }[];
            id: string;
            instructions: string;
        }[];
    }, {
        instructions: string;
        version: 1;
        enabled: boolean;
        minimumProbability: number;
        reactions: {
            description: string;
            emoji: string;
        }[];
        questions: {
            options: {
                id: string;
                description: string;
                followUp?: {
                    agentId: string;
                    instructions: string;
                    principalUserId?: string | undefined;
                } | undefined;
            }[];
            id: string;
            instructions: string;
        }[];
    }>>>;
    adminOnlyPosting: z.ZodOptional<z.ZodBoolean>;
    mandatoryAnnouncements: z.ZodOptional<z.ZodBoolean>;
    viewerCanConfigureAnnouncements: z.ZodOptional<z.ZodBoolean>;
    viewerCanPost: z.ZodOptional<z.ZodBoolean>;
    id: any;
    label: any;
    slug: z.ZodOptional<z.ZodNullable<z.ZodString>>;
    type: z.ZodEnum<["standard", "dm"]>;
    systemChannelType: z.ZodOptional<z.ZodEnum<["personal_assistant", "external_agent", "agent_email", "system_agent", "client_channel"]>>;
    dmUserId: any;
    isGroupDm: z.ZodOptional<z.ZodBoolean>;
    visibility: z.ZodEnum<["public", "protected", "private"]>;
    organizationId: any;
    scope: z.ZodOptional<z.ZodEnum<["project", "standalone", "clients"]>>;
    projectId: any;
    projectName: any;
    teamId: any;
    teamName: any;
    defaultThreadId: any;
    unreadCount: z.ZodOptional<z.ZodNumber>;
    lastMessageAt: any;
    topic: z.ZodOptional<z.ZodNullable<z.ZodString>>;
    description: z.ZodOptional<z.ZodNullable<z.ZodString>>;
    archivedAt: any;
    memberRole: z.ZodOptional<z.ZodNullable<z.ZodEnum<["owner", "admin", "member", "viewer"]>>>;
    muted: z.ZodOptional<z.ZodBoolean>;
    startWithLatestConversation: z.ZodOptional<z.ZodBoolean>;
    viewerCanManage: z.ZodBoolean;
    viewerCanManageAgents: z.ZodBoolean;
    viewerIsMember: z.ZodBoolean;
    personalAssistantPresences: z.ZodOptional<z.ZodArray<z.ZodObject<{
        id: z.ZodString;
        agentId: any;
        principalUserId: any;
        displayName: z.ZodString;
        mentionName: z.ZodString;
        avatarAttachmentId: z.ZodOptional<z.ZodNullable<z.ZodString>>;
        isPersonalAssistant: z.ZodLiteral<true>;
    }, "strip", z.ZodTypeAny, {
        [x: string]: any;
        id?: unknown;
        agentId?: unknown;
        principalUserId?: unknown;
        displayName?: unknown;
        mentionName?: unknown;
        avatarAttachmentId?: unknown;
        isPersonalAssistant?: unknown;
    }, {
        [x: string]: any;
        id?: unknown;
        agentId?: unknown;
        principalUserId?: unknown;
        displayName?: unknown;
        mentionName?: unknown;
        avatarAttachmentId?: unknown;
        isPersonalAssistant?: unknown;
    }>, "many">>;
    createdAt: any;
    updatedAt: any;
}, "strip", z.ZodTypeAny, {
    [x: string]: any;
    dashboardId?: unknown;
    clientsEndpointId?: unknown;
    decisionPolicy?: unknown;
    adminOnlyPosting?: unknown;
    mandatoryAnnouncements?: unknown;
    viewerCanConfigureAnnouncements?: unknown;
    viewerCanPost?: unknown;
    id?: unknown;
    label?: unknown;
    slug?: unknown;
    type?: unknown;
    systemChannelType?: unknown;
    dmUserId?: unknown;
    isGroupDm?: unknown;
    visibility?: unknown;
    organizationId?: unknown;
    scope?: unknown;
    projectId?: unknown;
    projectName?: unknown;
    teamId?: unknown;
    teamName?: unknown;
    defaultThreadId?: unknown;
    unreadCount?: unknown;
    lastMessageAt?: unknown;
    topic?: unknown;
    description?: unknown;
    archivedAt?: unknown;
    memberRole?: unknown;
    muted?: unknown;
    startWithLatestConversation?: unknown;
    viewerCanManage?: unknown;
    viewerCanManageAgents?: unknown;
    viewerIsMember?: unknown;
    personalAssistantPresences?: unknown;
    createdAt?: unknown;
    updatedAt?: unknown;
}, {
    [x: string]: any;
    dashboardId?: unknown;
    clientsEndpointId?: unknown;
    decisionPolicy?: unknown;
    adminOnlyPosting?: unknown;
    mandatoryAnnouncements?: unknown;
    viewerCanConfigureAnnouncements?: unknown;
    viewerCanPost?: unknown;
    id?: unknown;
    label?: unknown;
    slug?: unknown;
    type?: unknown;
    systemChannelType?: unknown;
    dmUserId?: unknown;
    isGroupDm?: unknown;
    visibility?: unknown;
    organizationId?: unknown;
    scope?: unknown;
    projectId?: unknown;
    projectName?: unknown;
    teamId?: unknown;
    teamName?: unknown;
    defaultThreadId?: unknown;
    unreadCount?: unknown;
    lastMessageAt?: unknown;
    topic?: unknown;
    description?: unknown;
    archivedAt?: unknown;
    memberRole?: unknown;
    muted?: unknown;
    startWithLatestConversation?: unknown;
    viewerCanManage?: unknown;
    viewerCanManageAgents?: unknown;
    viewerIsMember?: unknown;
    personalAssistantPresences?: unknown;
    createdAt?: unknown;
    updatedAt?: unknown;
}>, {
    [x: string]: any;
    dashboardId?: unknown;
    clientsEndpointId?: unknown;
    decisionPolicy?: unknown;
    adminOnlyPosting?: unknown;
    mandatoryAnnouncements?: unknown;
    viewerCanConfigureAnnouncements?: unknown;
    viewerCanPost?: unknown;
    id?: unknown;
    label?: unknown;
    slug?: unknown;
    type?: unknown;
    systemChannelType?: unknown;
    dmUserId?: unknown;
    isGroupDm?: unknown;
    visibility?: unknown;
    organizationId?: unknown;
    scope?: unknown;
    projectId?: unknown;
    projectName?: unknown;
    teamId?: unknown;
    teamName?: unknown;
    defaultThreadId?: unknown;
    unreadCount?: unknown;
    lastMessageAt?: unknown;
    topic?: unknown;
    description?: unknown;
    archivedAt?: unknown;
    memberRole?: unknown;
    muted?: unknown;
    startWithLatestConversation?: unknown;
    viewerCanManage?: unknown;
    viewerCanManageAgents?: unknown;
    viewerIsMember?: unknown;
    personalAssistantPresences?: unknown;
    createdAt?: unknown;
    updatedAt?: unknown;
}, {
    [x: string]: any;
    dashboardId?: unknown;
    clientsEndpointId?: unknown;
    decisionPolicy?: unknown;
    adminOnlyPosting?: unknown;
    mandatoryAnnouncements?: unknown;
    viewerCanConfigureAnnouncements?: unknown;
    viewerCanPost?: unknown;
    id?: unknown;
    label?: unknown;
    slug?: unknown;
    type?: unknown;
    systemChannelType?: unknown;
    dmUserId?: unknown;
    isGroupDm?: unknown;
    visibility?: unknown;
    organizationId?: unknown;
    scope?: unknown;
    projectId?: unknown;
    projectName?: unknown;
    teamId?: unknown;
    teamName?: unknown;
    defaultThreadId?: unknown;
    unreadCount?: unknown;
    lastMessageAt?: unknown;
    topic?: unknown;
    description?: unknown;
    archivedAt?: unknown;
    memberRole?: unknown;
    muted?: unknown;
    startWithLatestConversation?: unknown;
    viewerCanManage?: unknown;
    viewerCanManageAgents?: unknown;
    viewerIsMember?: unknown;
    personalAssistantPresences?: unknown;
    createdAt?: unknown;
    updatedAt?: unknown;
}>;
export type ChannelRecord = z.infer<typeof ChannelRecordSchema>;
/** Ordinary channel navigation requires the real project owner. */
export type ProjectOwnedChannelRecord = ChannelRecord & {
    projectId: string;
    projectName: string;
};
export declare const isProjectOwnedChannelRecord: (channel: ChannelRecord) => channel is ProjectOwnedChannelRecord;
/**
 * A project and a team, produced by `@nessie/team-admin` for both
 * `POST /api/projects` / `POST /api/teams` and the Agent Designer's
 * `project_create` / `team_create` tools — so, like `ChannelRecord`, the shape
 * has to live where both processes can see it.
 */
export declare const ProjectRecordSchema: z.ZodObject<{
    archivedAt: any;
    id: any;
    name: any;
    avatarEmoji: z.ZodNullable<z.ZodString>;
    avatarAttachmentId: z.ZodNullable<z.ZodString>;
    description: z.ZodOptional<z.ZodNullable<z.ZodString>>;
    organizationId: any;
    teamId: any;
    visibility: z.ZodOptional<z.ZodEnum<["public", "protected"]>>;
    memberCount: z.ZodNumber;
    teamCount: z.ZodOptional<z.ZodNumber>;
    channelCount: z.ZodOptional<z.ZodNumber>;
    createdAt: any;
}, "strip", z.ZodTypeAny, {
    [x: string]: any;
    archivedAt?: unknown;
    id?: unknown;
    name?: unknown;
    avatarEmoji?: unknown;
    avatarAttachmentId?: unknown;
    description?: unknown;
    organizationId?: unknown;
    teamId?: unknown;
    visibility?: unknown;
    memberCount?: unknown;
    teamCount?: unknown;
    channelCount?: unknown;
    createdAt?: unknown;
}, {
    [x: string]: any;
    archivedAt?: unknown;
    id?: unknown;
    name?: unknown;
    avatarEmoji?: unknown;
    avatarAttachmentId?: unknown;
    description?: unknown;
    organizationId?: unknown;
    teamId?: unknown;
    visibility?: unknown;
    memberCount?: unknown;
    teamCount?: unknown;
    channelCount?: unknown;
    createdAt?: unknown;
}>;
export type ProjectRecord = z.infer<typeof ProjectRecordSchema>;
/**
 * A person in a project, as somebody outside it may see them: who they are,
 * and nothing about what they do there.
 */
export declare const ProjectDirectoryMemberSchema: z.ZodObject<{
    userId: any;
    displayName: z.ZodNullable<z.ZodString>;
    avatarUrl: z.ZodNullable<z.ZodString>;
    avatarAttachmentId: z.ZodNullable<z.ZodString>;
}, "strip", z.ZodTypeAny, {
    [x: string]: any;
    userId?: unknown;
    displayName?: unknown;
    avatarUrl?: unknown;
    avatarAttachmentId?: unknown;
}, {
    [x: string]: any;
    userId?: unknown;
    displayName?: unknown;
    avatarUrl?: unknown;
    avatarAttachmentId?: unknown;
}>;
export type ProjectDirectoryMember = z.infer<typeof ProjectDirectoryMemberSchema>;
/**
 * One row of `GET /api/projects/directory` — every project in the organisation,
 * shaped by role (`docs/standards/team-model.md` → "What a person outside a
 * project may see").
 *
 * - `limited`: somebody outside the project. Its name, description and members
 *   and **nothing else** — no counts, avatar, boards, tasks, fields, sources,
 *   iterations, channels, settings or watchers. `.strict()` so a field added to
 *   the reader cannot reach an outsider without this schema changing too.
 * - `full`: a member of the project, or an organisation owner or admin, who may
 *   open it and gets the ordinary project record alongside.
 */
export declare const ProjectDirectoryEntrySchema: z.ZodDiscriminatedUnion<"access", [z.ZodObject<{
    access: z.ZodLiteral<"limited">;
    id: any;
    name: any;
    description: z.ZodNullable<z.ZodString>;
    visibility: z.ZodEnum<["public", "protected"]>;
    members: z.ZodArray<z.ZodObject<{
        userId: any;
        displayName: z.ZodNullable<z.ZodString>;
        avatarUrl: z.ZodNullable<z.ZodString>;
        avatarAttachmentId: z.ZodNullable<z.ZodString>;
    }, "strip", z.ZodTypeAny, {
        [x: string]: any;
        userId?: unknown;
        displayName?: unknown;
        avatarUrl?: unknown;
        avatarAttachmentId?: unknown;
    }, {
        [x: string]: any;
        userId?: unknown;
        displayName?: unknown;
        avatarUrl?: unknown;
        avatarAttachmentId?: unknown;
    }>, "many">;
}, "strict", z.ZodTypeAny, {
    [x: string]: any;
    access?: unknown;
    id?: unknown;
    name?: unknown;
    description?: unknown;
    visibility?: unknown;
    members?: unknown;
}, {
    [x: string]: any;
    access?: unknown;
    id?: unknown;
    name?: unknown;
    description?: unknown;
    visibility?: unknown;
    members?: unknown;
}>, z.ZodObject<{
    access: z.ZodLiteral<"full">;
    id: any;
    name: any;
    description: z.ZodNullable<z.ZodString>;
    visibility: z.ZodEnum<["public", "protected"]>;
    members: z.ZodArray<z.ZodObject<{
        userId: any;
        displayName: z.ZodNullable<z.ZodString>;
        avatarUrl: z.ZodNullable<z.ZodString>;
        avatarAttachmentId: z.ZodNullable<z.ZodString>;
    }, "strip", z.ZodTypeAny, {
        [x: string]: any;
        userId?: unknown;
        displayName?: unknown;
        avatarUrl?: unknown;
        avatarAttachmentId?: unknown;
    }, {
        [x: string]: any;
        userId?: unknown;
        displayName?: unknown;
        avatarUrl?: unknown;
        avatarAttachmentId?: unknown;
    }>, "many">;
    project: z.ZodObject<{
        archivedAt: any;
        id: any;
        name: any;
        avatarEmoji: z.ZodNullable<z.ZodString>;
        avatarAttachmentId: z.ZodNullable<z.ZodString>;
        description: z.ZodOptional<z.ZodNullable<z.ZodString>>;
        organizationId: any;
        teamId: any;
        visibility: z.ZodOptional<z.ZodEnum<["public", "protected"]>>;
        memberCount: z.ZodNumber;
        teamCount: z.ZodOptional<z.ZodNumber>;
        channelCount: z.ZodOptional<z.ZodNumber>;
        createdAt: any;
    }, "strip", z.ZodTypeAny, {
        [x: string]: any;
        archivedAt?: unknown;
        id?: unknown;
        name?: unknown;
        avatarEmoji?: unknown;
        avatarAttachmentId?: unknown;
        description?: unknown;
        organizationId?: unknown;
        teamId?: unknown;
        visibility?: unknown;
        memberCount?: unknown;
        teamCount?: unknown;
        channelCount?: unknown;
        createdAt?: unknown;
    }, {
        [x: string]: any;
        archivedAt?: unknown;
        id?: unknown;
        name?: unknown;
        avatarEmoji?: unknown;
        avatarAttachmentId?: unknown;
        description?: unknown;
        organizationId?: unknown;
        teamId?: unknown;
        visibility?: unknown;
        memberCount?: unknown;
        teamCount?: unknown;
        channelCount?: unknown;
        createdAt?: unknown;
    }>;
    viewerIsMember: z.ZodBoolean;
}, "strict", z.ZodTypeAny, {
    [x: string]: any;
    access?: unknown;
    id?: unknown;
    name?: unknown;
    description?: unknown;
    visibility?: unknown;
    members?: unknown;
    project?: unknown;
    viewerIsMember?: unknown;
}, {
    [x: string]: any;
    access?: unknown;
    id?: unknown;
    name?: unknown;
    description?: unknown;
    visibility?: unknown;
    members?: unknown;
    project?: unknown;
    viewerIsMember?: unknown;
}>]>;
export type ProjectDirectoryEntry = z.infer<typeof ProjectDirectoryEntrySchema>;
/**
 * One row of a channel directory or single-channel read for a non-member.
 * A protected standard channel exposes its name and the viewer's request state.
 * Members and viewers of public standard channels receive a full record.
 */
export declare const LockedChannelDoorSchema: z.ZodObject<{
    id: any;
    label: any;
    projectId: any;
}, "strict", z.ZodTypeAny, {
    [x: string]: any;
    id?: unknown;
    label?: unknown;
    projectId?: unknown;
}, {
    [x: string]: any;
    id?: unknown;
    label?: unknown;
    projectId?: unknown;
}>;
export type LockedChannelDoor = z.infer<typeof LockedChannelDoorSchema>;
export declare const ChannelDirectoryEntrySchema: z.ZodDiscriminatedUnion<"access", [z.ZodObject<{
    access: z.ZodLiteral<"limited">;
    id: any;
    label: any;
    description: z.ZodNullable<z.ZodString>;
    visibility: z.ZodEnum<["public", "protected"]>;
    accessRequestState: z.ZodOptional<z.ZodEnum<["available", "pending", "archived"]>>;
    members: z.ZodArray<z.ZodObject<{
        userId: any;
        displayName: z.ZodNullable<z.ZodString>;
        avatarUrl: z.ZodNullable<z.ZodString>;
        avatarAttachmentId: z.ZodNullable<z.ZodString>;
    }, "strip", z.ZodTypeAny, {
        [x: string]: any;
        userId?: unknown;
        displayName?: unknown;
        avatarUrl?: unknown;
        avatarAttachmentId?: unknown;
    }, {
        [x: string]: any;
        userId?: unknown;
        displayName?: unknown;
        avatarUrl?: unknown;
        avatarAttachmentId?: unknown;
    }>, "many">;
    projectName: any;
    teamName: any;
}, "strict", z.ZodTypeAny, {
    [x: string]: any;
    access?: unknown;
    id?: unknown;
    label?: unknown;
    description?: unknown;
    visibility?: unknown;
    accessRequestState?: unknown;
    members?: unknown;
    projectName?: unknown;
    teamName?: unknown;
}, {
    [x: string]: any;
    access?: unknown;
    id?: unknown;
    label?: unknown;
    description?: unknown;
    visibility?: unknown;
    accessRequestState?: unknown;
    members?: unknown;
    projectName?: unknown;
    teamName?: unknown;
}>, z.ZodObject<{
    access: z.ZodLiteral<"full">;
    channel: z.ZodEffects<z.ZodObject<{
        /** Integrated conversation: access and lifetime belong to this dashboard. */
        dashboardId: z.ZodOptional<z.ZodNullable<z.ZodString>>;
        /** Clients owns navigation for this internal activity room. */
        clientsEndpointId: z.ZodOptional<z.ZodString>;
        decisionPolicy: z.ZodOptional<z.ZodNullable<z.ZodEffects<z.ZodObject<{
            version: z.ZodLiteral<1>;
            enabled: z.ZodBoolean;
            instructions: z.ZodString;
            minimumProbability: z.ZodNumber;
            reactions: z.ZodArray<z.ZodObject<{
                emoji: z.ZodEffects<z.ZodEffects<z.ZodString, string, string>, string, string>;
                description: z.ZodString;
            }, "strict", z.ZodTypeAny, {
                description: string;
                emoji: string;
            }, {
                description: string;
                emoji: string;
            }>, "many">;
            questions: z.ZodArray<z.ZodEffects<z.ZodObject<{
                id: z.ZodString;
                instructions: z.ZodString;
                options: z.ZodArray<z.ZodObject<{
                    id: z.ZodString;
                    description: z.ZodString;
                    followUp: z.ZodOptional<z.ZodObject<{
                        agentId: z.ZodString;
                        principalUserId: z.ZodOptional<z.ZodString>;
                        instructions: z.ZodString;
                    }, "strict", z.ZodTypeAny, {
                        agentId: string;
                        instructions: string;
                        principalUserId?: string | undefined;
                    }, {
                        agentId: string;
                        instructions: string;
                        principalUserId?: string | undefined;
                    }>>;
                }, "strict", z.ZodTypeAny, {
                    id: string;
                    description: string;
                    followUp?: {
                        agentId: string;
                        instructions: string;
                        principalUserId?: string | undefined;
                    } | undefined;
                }, {
                    id: string;
                    description: string;
                    followUp?: {
                        agentId: string;
                        instructions: string;
                        principalUserId?: string | undefined;
                    } | undefined;
                }>, "many">;
            }, "strict", z.ZodTypeAny, {
                options: {
                    id: string;
                    description: string;
                    followUp?: {
                        agentId: string;
                        instructions: string;
                        principalUserId?: string | undefined;
                    } | undefined;
                }[];
                id: string;
                instructions: string;
            }, {
                options: {
                    id: string;
                    description: string;
                    followUp?: {
                        agentId: string;
                        instructions: string;
                        principalUserId?: string | undefined;
                    } | undefined;
                }[];
                id: string;
                instructions: string;
            }>, {
                options: {
                    id: string;
                    description: string;
                    followUp?: {
                        agentId: string;
                        instructions: string;
                        principalUserId?: string | undefined;
                    } | undefined;
                }[];
                id: string;
                instructions: string;
            }, {
                options: {
                    id: string;
                    description: string;
                    followUp?: {
                        agentId: string;
                        instructions: string;
                        principalUserId?: string | undefined;
                    } | undefined;
                }[];
                id: string;
                instructions: string;
            }>, "many">;
        }, "strict", z.ZodTypeAny, {
            instructions: string;
            version: 1;
            enabled: boolean;
            minimumProbability: number;
            reactions: {
                description: string;
                emoji: string;
            }[];
            questions: {
                options: {
                    id: string;
                    description: string;
                    followUp?: {
                        agentId: string;
                        instructions: string;
                        principalUserId?: string | undefined;
                    } | undefined;
                }[];
                id: string;
                instructions: string;
            }[];
        }, {
            instructions: string;
            version: 1;
            enabled: boolean;
            minimumProbability: number;
            reactions: {
                description: string;
                emoji: string;
            }[];
            questions: {
                options: {
                    id: string;
                    description: string;
                    followUp?: {
                        agentId: string;
                        instructions: string;
                        principalUserId?: string | undefined;
                    } | undefined;
                }[];
                id: string;
                instructions: string;
            }[];
        }>, {
            instructions: string;
            version: 1;
            enabled: boolean;
            minimumProbability: number;
            reactions: {
                description: string;
                emoji: string;
            }[];
            questions: {
                options: {
                    id: string;
                    description: string;
                    followUp?: {
                        agentId: string;
                        instructions: string;
                        principalUserId?: string | undefined;
                    } | undefined;
                }[];
                id: string;
                instructions: string;
            }[];
        }, {
            instructions: string;
            version: 1;
            enabled: boolean;
            minimumProbability: number;
            reactions: {
                description: string;
                emoji: string;
            }[];
            questions: {
                options: {
                    id: string;
                    description: string;
                    followUp?: {
                        agentId: string;
                        instructions: string;
                        principalUserId?: string | undefined;
                    } | undefined;
                }[];
                id: string;
                instructions: string;
            }[];
        }>>>;
        adminOnlyPosting: z.ZodOptional<z.ZodBoolean>;
        mandatoryAnnouncements: z.ZodOptional<z.ZodBoolean>;
        viewerCanConfigureAnnouncements: z.ZodOptional<z.ZodBoolean>;
        viewerCanPost: z.ZodOptional<z.ZodBoolean>;
        id: any;
        label: any;
        slug: z.ZodOptional<z.ZodNullable<z.ZodString>>;
        type: z.ZodEnum<["standard", "dm"]>;
        systemChannelType: z.ZodOptional<z.ZodEnum<["personal_assistant", "external_agent", "agent_email", "system_agent", "client_channel"]>>;
        dmUserId: any;
        isGroupDm: z.ZodOptional<z.ZodBoolean>;
        visibility: z.ZodEnum<["public", "protected", "private"]>;
        organizationId: any;
        scope: z.ZodOptional<z.ZodEnum<["project", "standalone", "clients"]>>;
        projectId: any;
        projectName: any;
        teamId: any;
        teamName: any;
        defaultThreadId: any;
        unreadCount: z.ZodOptional<z.ZodNumber>;
        lastMessageAt: any;
        topic: z.ZodOptional<z.ZodNullable<z.ZodString>>;
        description: z.ZodOptional<z.ZodNullable<z.ZodString>>;
        archivedAt: any;
        memberRole: z.ZodOptional<z.ZodNullable<z.ZodEnum<["owner", "admin", "member", "viewer"]>>>;
        muted: z.ZodOptional<z.ZodBoolean>;
        startWithLatestConversation: z.ZodOptional<z.ZodBoolean>;
        viewerCanManage: z.ZodBoolean;
        viewerCanManageAgents: z.ZodBoolean;
        viewerIsMember: z.ZodBoolean;
        personalAssistantPresences: z.ZodOptional<z.ZodArray<z.ZodObject<{
            id: z.ZodString;
            agentId: any;
            principalUserId: any;
            displayName: z.ZodString;
            mentionName: z.ZodString;
            avatarAttachmentId: z.ZodOptional<z.ZodNullable<z.ZodString>>;
            isPersonalAssistant: z.ZodLiteral<true>;
        }, "strip", z.ZodTypeAny, {
            [x: string]: any;
            id?: unknown;
            agentId?: unknown;
            principalUserId?: unknown;
            displayName?: unknown;
            mentionName?: unknown;
            avatarAttachmentId?: unknown;
            isPersonalAssistant?: unknown;
        }, {
            [x: string]: any;
            id?: unknown;
            agentId?: unknown;
            principalUserId?: unknown;
            displayName?: unknown;
            mentionName?: unknown;
            avatarAttachmentId?: unknown;
            isPersonalAssistant?: unknown;
        }>, "many">>;
        createdAt: any;
        updatedAt: any;
    }, "strip", z.ZodTypeAny, {
        [x: string]: any;
        dashboardId?: unknown;
        clientsEndpointId?: unknown;
        decisionPolicy?: unknown;
        adminOnlyPosting?: unknown;
        mandatoryAnnouncements?: unknown;
        viewerCanConfigureAnnouncements?: unknown;
        viewerCanPost?: unknown;
        id?: unknown;
        label?: unknown;
        slug?: unknown;
        type?: unknown;
        systemChannelType?: unknown;
        dmUserId?: unknown;
        isGroupDm?: unknown;
        visibility?: unknown;
        organizationId?: unknown;
        scope?: unknown;
        projectId?: unknown;
        projectName?: unknown;
        teamId?: unknown;
        teamName?: unknown;
        defaultThreadId?: unknown;
        unreadCount?: unknown;
        lastMessageAt?: unknown;
        topic?: unknown;
        description?: unknown;
        archivedAt?: unknown;
        memberRole?: unknown;
        muted?: unknown;
        startWithLatestConversation?: unknown;
        viewerCanManage?: unknown;
        viewerCanManageAgents?: unknown;
        viewerIsMember?: unknown;
        personalAssistantPresences?: unknown;
        createdAt?: unknown;
        updatedAt?: unknown;
    }, {
        [x: string]: any;
        dashboardId?: unknown;
        clientsEndpointId?: unknown;
        decisionPolicy?: unknown;
        adminOnlyPosting?: unknown;
        mandatoryAnnouncements?: unknown;
        viewerCanConfigureAnnouncements?: unknown;
        viewerCanPost?: unknown;
        id?: unknown;
        label?: unknown;
        slug?: unknown;
        type?: unknown;
        systemChannelType?: unknown;
        dmUserId?: unknown;
        isGroupDm?: unknown;
        visibility?: unknown;
        organizationId?: unknown;
        scope?: unknown;
        projectId?: unknown;
        projectName?: unknown;
        teamId?: unknown;
        teamName?: unknown;
        defaultThreadId?: unknown;
        unreadCount?: unknown;
        lastMessageAt?: unknown;
        topic?: unknown;
        description?: unknown;
        archivedAt?: unknown;
        memberRole?: unknown;
        muted?: unknown;
        startWithLatestConversation?: unknown;
        viewerCanManage?: unknown;
        viewerCanManageAgents?: unknown;
        viewerIsMember?: unknown;
        personalAssistantPresences?: unknown;
        createdAt?: unknown;
        updatedAt?: unknown;
    }>, {
        [x: string]: any;
        dashboardId?: unknown;
        clientsEndpointId?: unknown;
        decisionPolicy?: unknown;
        adminOnlyPosting?: unknown;
        mandatoryAnnouncements?: unknown;
        viewerCanConfigureAnnouncements?: unknown;
        viewerCanPost?: unknown;
        id?: unknown;
        label?: unknown;
        slug?: unknown;
        type?: unknown;
        systemChannelType?: unknown;
        dmUserId?: unknown;
        isGroupDm?: unknown;
        visibility?: unknown;
        organizationId?: unknown;
        scope?: unknown;
        projectId?: unknown;
        projectName?: unknown;
        teamId?: unknown;
        teamName?: unknown;
        defaultThreadId?: unknown;
        unreadCount?: unknown;
        lastMessageAt?: unknown;
        topic?: unknown;
        description?: unknown;
        archivedAt?: unknown;
        memberRole?: unknown;
        muted?: unknown;
        startWithLatestConversation?: unknown;
        viewerCanManage?: unknown;
        viewerCanManageAgents?: unknown;
        viewerIsMember?: unknown;
        personalAssistantPresences?: unknown;
        createdAt?: unknown;
        updatedAt?: unknown;
    }, {
        [x: string]: any;
        dashboardId?: unknown;
        clientsEndpointId?: unknown;
        decisionPolicy?: unknown;
        adminOnlyPosting?: unknown;
        mandatoryAnnouncements?: unknown;
        viewerCanConfigureAnnouncements?: unknown;
        viewerCanPost?: unknown;
        id?: unknown;
        label?: unknown;
        slug?: unknown;
        type?: unknown;
        systemChannelType?: unknown;
        dmUserId?: unknown;
        isGroupDm?: unknown;
        visibility?: unknown;
        organizationId?: unknown;
        scope?: unknown;
        projectId?: unknown;
        projectName?: unknown;
        teamId?: unknown;
        teamName?: unknown;
        defaultThreadId?: unknown;
        unreadCount?: unknown;
        lastMessageAt?: unknown;
        topic?: unknown;
        description?: unknown;
        archivedAt?: unknown;
        memberRole?: unknown;
        muted?: unknown;
        startWithLatestConversation?: unknown;
        viewerCanManage?: unknown;
        viewerCanManageAgents?: unknown;
        viewerIsMember?: unknown;
        personalAssistantPresences?: unknown;
        createdAt?: unknown;
        updatedAt?: unknown;
    }>;
    viewerIsMember: z.ZodBoolean;
}, "strict", z.ZodTypeAny, {
    channel: {
        [x: string]: any;
        dashboardId?: unknown;
        clientsEndpointId?: unknown;
        decisionPolicy?: unknown;
        adminOnlyPosting?: unknown;
        mandatoryAnnouncements?: unknown;
        viewerCanConfigureAnnouncements?: unknown;
        viewerCanPost?: unknown;
        id?: unknown;
        label?: unknown;
        slug?: unknown;
        type?: unknown;
        systemChannelType?: unknown;
        dmUserId?: unknown;
        isGroupDm?: unknown;
        visibility?: unknown;
        organizationId?: unknown;
        scope?: unknown;
        projectId?: unknown;
        projectName?: unknown;
        teamId?: unknown;
        teamName?: unknown;
        defaultThreadId?: unknown;
        unreadCount?: unknown;
        lastMessageAt?: unknown;
        topic?: unknown;
        description?: unknown;
        archivedAt?: unknown;
        memberRole?: unknown;
        muted?: unknown;
        startWithLatestConversation?: unknown;
        viewerCanManage?: unknown;
        viewerCanManageAgents?: unknown;
        viewerIsMember?: unknown;
        personalAssistantPresences?: unknown;
        createdAt?: unknown;
        updatedAt?: unknown;
    };
    access: "full";
    viewerIsMember: boolean;
}, {
    channel: {
        [x: string]: any;
        dashboardId?: unknown;
        clientsEndpointId?: unknown;
        decisionPolicy?: unknown;
        adminOnlyPosting?: unknown;
        mandatoryAnnouncements?: unknown;
        viewerCanConfigureAnnouncements?: unknown;
        viewerCanPost?: unknown;
        id?: unknown;
        label?: unknown;
        slug?: unknown;
        type?: unknown;
        systemChannelType?: unknown;
        dmUserId?: unknown;
        isGroupDm?: unknown;
        visibility?: unknown;
        organizationId?: unknown;
        scope?: unknown;
        projectId?: unknown;
        projectName?: unknown;
        teamId?: unknown;
        teamName?: unknown;
        defaultThreadId?: unknown;
        unreadCount?: unknown;
        lastMessageAt?: unknown;
        topic?: unknown;
        description?: unknown;
        archivedAt?: unknown;
        memberRole?: unknown;
        muted?: unknown;
        startWithLatestConversation?: unknown;
        viewerCanManage?: unknown;
        viewerCanManageAgents?: unknown;
        viewerIsMember?: unknown;
        personalAssistantPresences?: unknown;
        createdAt?: unknown;
        updatedAt?: unknown;
    };
    access: "full";
    viewerIsMember: boolean;
}>]>;
export type ChannelDirectoryEntry = z.infer<typeof ChannelDirectoryEntrySchema>;
export declare const TeamCallProviderSchema: z.ZodEnum<["google_meet", "jitsi", "microsoft_teams"]>;
export declare const TeamRecordSchema: z.ZodObject<{
    id: any;
    name: any;
    projectId: any;
    projectIds: z.ZodOptional<z.ZodArray<any, "many">>;
    callProvider: z.ZodEnum<["google_meet", "jitsi", "microsoft_teams"]>;
    memberCount: z.ZodOptional<z.ZodNullable<z.ZodNumber>>;
    organizationWide: z.ZodOptional<z.ZodBoolean>;
    viewerIsMember: z.ZodOptional<z.ZodBoolean>;
    createdAt: any;
}, "strip", z.ZodTypeAny, {
    [x: string]: any;
    id?: unknown;
    name?: unknown;
    projectId?: unknown;
    projectIds?: unknown;
    callProvider?: unknown;
    memberCount?: unknown;
    organizationWide?: unknown;
    viewerIsMember?: unknown;
    createdAt?: unknown;
}, {
    [x: string]: any;
    id?: unknown;
    name?: unknown;
    projectId?: unknown;
    projectIds?: unknown;
    callProvider?: unknown;
    memberCount?: unknown;
    organizationWide?: unknown;
    viewerIsMember?: unknown;
    createdAt?: unknown;
}>;
export type TeamRecord = z.infer<typeof TeamRecordSchema>;
export declare const UnreadDirectMessagePreviewSchema: z.ZodObject<{
    content: z.ZodString;
    createdAt: any;
    deleted: z.ZodOptional<z.ZodLiteral<true>>;
    restricted: z.ZodOptional<z.ZodLiteral<true>>;
}, "strip", z.ZodTypeAny, {
    [x: string]: any;
    content?: unknown;
    createdAt?: unknown;
    deleted?: unknown;
    restricted?: unknown;
}, {
    [x: string]: any;
    content?: unknown;
    createdAt?: unknown;
    deleted?: unknown;
    restricted?: unknown;
}>;
export type UnreadDirectMessagePreview = z.infer<typeof UnreadDirectMessagePreviewSchema>;
export declare const UnreadDirectMessageRecordSchema: z.ZodObject<{
    channelId: any;
    channelLabel: any;
    latestMessage: z.ZodObject<{
        content: z.ZodString;
        createdAt: any;
        deleted: z.ZodOptional<z.ZodLiteral<true>>;
        restricted: z.ZodOptional<z.ZodLiteral<true>>;
    }, "strip", z.ZodTypeAny, {
        [x: string]: any;
        content?: unknown;
        createdAt?: unknown;
        deleted?: unknown;
        restricted?: unknown;
    }, {
        [x: string]: any;
        content?: unknown;
        createdAt?: unknown;
        deleted?: unknown;
        restricted?: unknown;
    }>;
    unreadCount: z.ZodNumber;
}, "strip", z.ZodTypeAny, {
    [x: string]: any;
    channelId?: unknown;
    channelLabel?: unknown;
    latestMessage?: unknown;
    unreadCount?: unknown;
}, {
    [x: string]: any;
    channelId?: unknown;
    channelLabel?: unknown;
    latestMessage?: unknown;
    unreadCount?: unknown;
}>;
export type UnreadDirectMessageRecord = z.infer<typeof UnreadDirectMessageRecordSchema>;
export declare const UnreadDirectMessagesResponseSchema: z.ZodObject<{
    items: z.ZodArray<z.ZodObject<{
        channelId: any;
        channelLabel: any;
        latestMessage: z.ZodObject<{
            content: z.ZodString;
            createdAt: any;
            deleted: z.ZodOptional<z.ZodLiteral<true>>;
            restricted: z.ZodOptional<z.ZodLiteral<true>>;
        }, "strip", z.ZodTypeAny, {
            [x: string]: any;
            content?: unknown;
            createdAt?: unknown;
            deleted?: unknown;
            restricted?: unknown;
        }, {
            [x: string]: any;
            content?: unknown;
            createdAt?: unknown;
            deleted?: unknown;
            restricted?: unknown;
        }>;
        unreadCount: z.ZodNumber;
    }, "strip", z.ZodTypeAny, {
        [x: string]: any;
        channelId?: unknown;
        channelLabel?: unknown;
        latestMessage?: unknown;
        unreadCount?: unknown;
    }, {
        [x: string]: any;
        channelId?: unknown;
        channelLabel?: unknown;
        latestMessage?: unknown;
        unreadCount?: unknown;
    }>, "many">;
}, "strip", z.ZodTypeAny, {
    items: {
        [x: string]: any;
        channelId?: unknown;
        channelLabel?: unknown;
        latestMessage?: unknown;
        unreadCount?: unknown;
    }[];
}, {
    items: {
        [x: string]: any;
        channelId?: unknown;
        channelLabel?: unknown;
        latestMessage?: unknown;
        unreadCount?: unknown;
    }[];
}>;
export type UnreadDirectMessagesResponse = z.infer<typeof UnreadDirectMessagesResponseSchema>;
export declare const AGENT_AVATAR_BACKGROUND_COLORS: readonly ["#F8D7DA", "#FCE1C3", "#F9EDB7", "#D9F0D3", "#CDEDE7", "#D5E8FA", "#E1D8FA", "#F3D7EB"];
export declare const AgentAvatarBackgroundColorSchema: z.ZodEnum<["#F8D7DA", "#FCE1C3", "#F9EDB7", "#D9F0D3", "#CDEDE7", "#D5E8FA", "#E1D8FA", "#F3D7EB"]>;
export type AgentAvatarBackgroundColor = z.infer<typeof AgentAvatarBackgroundColorSchema>;
/**
 * The palette entry an agent falls back to when it has chosen no background,
 * derived from its id so the same agent keeps the same colour on every surface
 * without storing one.
 *
 * It lives here rather than beside the avatar component because the browser is
 * no longer the only thing that draws an agent: when an agent edits a
 * spreadsheet the worker publishes presence frames carrying its colour, and the
 * person watching has to see the same colour the avatar uses. Two independent
 * derivations of "which palette entry is this agent" would drift the moment
 * either side changed its hash.
 */
export declare const fallbackAgentBackgroundColor: (agentId?: string | null) => AgentAvatarBackgroundColor;
/**
 * Whether the recorded steward is still an entitled member of the agent's
 * organization, re-derived on every read rather than implied by the stored
 * pointer. `unknown` is honest rather than optimistic: it means no local
 * membership row answered, which phase 1 cannot distinguish from "removed
 * upstream" without the org-wide roster read.
 */
export declare const AgentOwnerStateSchema: z.ZodEnum<["active", "deactivated", "unknown"]>;
export type AgentOwnerState = z.infer<typeof AgentOwnerStateSchema>;
export declare const AgentVisibilitySchema: z.ZodEnum<["team", "private"]>;
export type AgentVisibility = z.infer<typeof AgentVisibilitySchema>;
/**
 * The display projection for an agent's steward. It exists because there is no
 * guarantee that a steward still appears in the people directory — `GET
 * /api/users` omits deactivated people from a member's view and the UOA roster
 * is keyed by subject — so without this an owner cell could render an id and
 * nothing else.
 *
 * Deliberately carries no `uoaSub`: an agent is visible across teams through any
 * public channel, so inlining a UOA subject would be a cross-team identity
 * disclosure decided before the org-wide directory entitlement has been.
 */
export declare const AgentOwnerSchema: z.ZodObject<{
    userId: z.ZodString;
    displayName: z.ZodOptional<z.ZodString>;
    avatarAttachmentId: z.ZodOptional<z.ZodNullable<z.ZodString>>;
    ownerState: z.ZodEnum<["active", "deactivated", "unknown"]>;
}, "strip", z.ZodTypeAny, {
    userId: string;
    ownerState: "unknown" | "active" | "deactivated";
    displayName?: string | undefined;
    avatarAttachmentId?: string | null | undefined;
}, {
    userId: string;
    ownerState: "unknown" | "active" | "deactivated";
    displayName?: string | undefined;
    avatarAttachmentId?: string | null | undefined;
}>;
export type AgentOwner = z.infer<typeof AgentOwnerSchema>;
export declare const AgentRecordSchema: z.ZodObject<{
    recruitKey: z.ZodOptional<z.ZodString>;
    teamId: any;
    id: any;
    name: any;
    role: any;
    status: z.ZodEnum<["idle", "thinking", "executing", "waiting_approval", "waiting_input", "error", "offline"]>;
    /** Stewardship pointer. Null = unowned, a real category rather than an error. */
    ownerUserId: z.ZodOptional<z.ZodNullable<z.ZodString>>;
    /** Resolved steward for display; null whenever `ownerUserId` is null. */
    owner: z.ZodOptional<z.ZodNullable<z.ZodObject<{
        userId: z.ZodString;
        displayName: z.ZodOptional<z.ZodString>;
        avatarAttachmentId: z.ZodOptional<z.ZodNullable<z.ZodString>>;
        ownerState: z.ZodEnum<["active", "deactivated", "unknown"]>;
    }, "strip", z.ZodTypeAny, {
        userId: string;
        ownerState: "unknown" | "active" | "deactivated";
        displayName?: string | undefined;
        avatarAttachmentId?: string | null | undefined;
    }, {
        userId: string;
        ownerState: "unknown" | "active" | "deactivated";
        displayName?: string | undefined;
        avatarAttachmentId?: string | null | undefined;
    }>>>;
    agentKind: z.ZodOptional<z.ZodEnum<["shared", "personal_assistant"]>>;
    systemManaged: z.ZodOptional<z.ZodBoolean>;
    /**
     * The global-agent blueprint this row instantiates, when it is one.
     *
     * Read-only and server-written — no create or update body accepts it. It is
     * here so a client can say "this is the Agent Designer" structurally instead
     * of matching a display name, which is what the sidebar's identity and its
     * "Continue in chat" doorway need.
     */
    systemSlug: z.ZodOptional<z.ZodNullable<z.ZodString>>;
    /**
     * Server-decided: this agent is reached through the caller's own
     * pre-provisioned home DM, so addressing it opens that conversation instead
     * of binding it into a new one. Present only when true. It is what puts the
     * Personal Assistant, a global agent such as the Agent Designer, and a
     * person's own private agent in the "New message" address book without any
     * client naming a slug.
     */
    dmAddressable: z.ZodOptional<z.ZodBoolean>;
    visibility: z.ZodEnum<["team", "private"]>;
    /** Owner-only DM provisioned together with a private agent. */
    homeChannelId: any;
    surfacePolicy: z.ZodOptional<z.ZodEnum<["shared", "dm_only"]>>;
    delegationMode: z.ZodOptional<z.ZodEnum<["none", "act_as_requesting_user"]>>;
    currentRunId: any;
    currentToolName: z.ZodOptional<z.ZodString>;
    currentToolStartedAt: any;
    lastActivityAt: any;
    systemPrompt: z.ZodOptional<z.ZodString>;
    parentAgentId: any;
    provider: z.ZodOptional<z.ZodString>;
    model: z.ZodOptional<z.ZodString>;
    /**
     * The tier of the organisation's models this agent runs on. It is what
     * applies whenever `provider` and `model` are absent — an agent on a
     * person's own model (a signed-in plan or a local model, which do carry a
     * `provider`) ignores it. The model behind a tier is the installation's
     * plan under the team's residency, read from `GET /api/inference/tiers`.
     */
    modelTier: z.ZodOptional<z.ZodEnum<["low", "medium", "high", "xhigh", "max", "ultra"]>>;
    /**
     * Thinking on the organisation's models, relative to the level: `quick`,
     * `deep`, or null/absent for Standard. Ignored on a person's own model.
     */
    thinking: z.ZodOptional<z.ZodNullable<z.ZodEnum<["quick", "deep"]>>>;
    /**
     * WHICH linked personal subscription this agent spends, when `provider` is a
     * `subscription/<key>` value. Read-only here and absent on a Ledger agent.
     *
     * The pair (provider, model) cannot tell two accounts at one provider apart,
     * so without this an edit form could only guess which one the agent is on —
     * and a save of an unrelated field would silently move its spend to the
     * other account.
     */
    modelSubscriptionId: z.ZodOptional<z.ZodString>;
    /** Exact local-device consent selected by the Designer Save transaction. */
    localInferenceBindingId: z.ZodOptional<z.ZodString>;
    effort: z.ZodOptional<z.ZodEnum<["none", "low", "medium", "high", "xhigh", "max"]>>;
    contextStrategy: z.ZodOptional<z.ZodEnum<["standard", "agent_managed"]>>;
    /** Customer default enforced in UOA for each newly admitted paid run. */
    defaultRunCreditCap: z.ZodOptional<z.ZodNullable<z.ZodEffects<z.ZodString, string, string>>>;
    todosEnabled: z.ZodBoolean;
    /**
     * The Gemini Live voice this agent speaks in on a call. Absent = the
     * deployment default; the value is one of `GEMINI_LIVE_VOICES`.
     */
    voiceName: z.ZodOptional<z.ZodNullable<z.ZodEnum<["marin", "cedar", "pearl", "quartz", "ripple", "halo", "vesper", "willow", "stone", "gleam", "meridian", "sage", "coral", "ash", "verse", "ballad", "alloy", "echo", "shimmer", "Charon", "Puck", "Kore", "Fenrir", "Aoede", "Leda", "Orus", "Zephyr"]>>>;
    /**
     * How this agent talks to people, in the person's own words. Reaches both the
     * typed system prompt and the voice call's system instruction.
     */
    speakingStyle: z.ZodOptional<z.ZodNullable<z.ZodString>>;
    /** Server-decided browser capability; never inferred from a connection. */
    browserEnabled: z.ZodOptional<z.ZodBoolean>;
    toolPolicy: z.ZodOptional<z.ZodRecord<z.ZodString, z.ZodBoolean>>;
    avatarAttachmentId: z.ZodOptional<z.ZodNullable<z.ZodString>>;
    avatarBackgroundColor: z.ZodOptional<z.ZodEnum<["#F8D7DA", "#FCE1C3", "#F9EDB7", "#D9F0D3", "#CDEDE7", "#D5E8FA", "#E1D8FA", "#F3D7EB"]>>;
    /** Where the portrait came from; drawing a new one is charged to the team. */
    avatarOrigin: z.ZodOptional<z.ZodNullable<z.ZodEnum<["generated", "stock", "uploaded"]>>>;
    createdAt: any;
    updatedAt: any;
    channelIds: z.ZodArray<any, "many">;
}, "strip", z.ZodTypeAny, {
    [x: string]: any;
    recruitKey?: unknown;
    teamId?: unknown;
    id?: unknown;
    name?: unknown;
    role?: unknown;
    status?: unknown;
    ownerUserId?: unknown;
    owner?: unknown;
    agentKind?: unknown;
    systemManaged?: unknown;
    systemSlug?: unknown;
    dmAddressable?: unknown;
    visibility?: unknown;
    homeChannelId?: unknown;
    surfacePolicy?: unknown;
    delegationMode?: unknown;
    currentRunId?: unknown;
    currentToolName?: unknown;
    currentToolStartedAt?: unknown;
    lastActivityAt?: unknown;
    systemPrompt?: unknown;
    parentAgentId?: unknown;
    provider?: unknown;
    model?: unknown;
    modelTier?: unknown;
    thinking?: unknown;
    modelSubscriptionId?: unknown;
    localInferenceBindingId?: unknown;
    effort?: unknown;
    contextStrategy?: unknown;
    defaultRunCreditCap?: unknown;
    todosEnabled?: unknown;
    voiceName?: unknown;
    speakingStyle?: unknown;
    browserEnabled?: unknown;
    toolPolicy?: unknown;
    avatarAttachmentId?: unknown;
    avatarBackgroundColor?: unknown;
    avatarOrigin?: unknown;
    createdAt?: unknown;
    updatedAt?: unknown;
    channelIds?: unknown;
}, {
    [x: string]: any;
    recruitKey?: unknown;
    teamId?: unknown;
    id?: unknown;
    name?: unknown;
    role?: unknown;
    status?: unknown;
    ownerUserId?: unknown;
    owner?: unknown;
    agentKind?: unknown;
    systemManaged?: unknown;
    systemSlug?: unknown;
    dmAddressable?: unknown;
    visibility?: unknown;
    homeChannelId?: unknown;
    surfacePolicy?: unknown;
    delegationMode?: unknown;
    currentRunId?: unknown;
    currentToolName?: unknown;
    currentToolStartedAt?: unknown;
    lastActivityAt?: unknown;
    systemPrompt?: unknown;
    parentAgentId?: unknown;
    provider?: unknown;
    model?: unknown;
    modelTier?: unknown;
    thinking?: unknown;
    modelSubscriptionId?: unknown;
    localInferenceBindingId?: unknown;
    effort?: unknown;
    contextStrategy?: unknown;
    defaultRunCreditCap?: unknown;
    todosEnabled?: unknown;
    voiceName?: unknown;
    speakingStyle?: unknown;
    browserEnabled?: unknown;
    toolPolicy?: unknown;
    avatarAttachmentId?: unknown;
    avatarBackgroundColor?: unknown;
    avatarOrigin?: unknown;
    createdAt?: unknown;
    updatedAt?: unknown;
    channelIds?: unknown;
}>;
export type AgentRecord = z.infer<typeof AgentRecordSchema>;
export * from './agent-trigger-records.js';
