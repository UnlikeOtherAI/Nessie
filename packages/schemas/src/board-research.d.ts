import { z } from 'zod';
/** Human-authored choices. This shape contains no authority or identity proof. */
export declare const BoardResearchPolicySchema: z.ZodEffects<z.ZodObject<{
    coordinatorAgentId: z.ZodString;
    readyTriggerId: z.ZodString;
    readyColumnId: z.ZodString;
    crmRegistryEntryIds: z.ZodEffects<z.ZodArray<z.ZodString, "many">, string[], string[]>;
    crmReadRegistryEntryIds: z.ZodArray<z.ZodString, "many">;
    localOnly: z.ZodDefault<z.ZodLiteral<true>>;
    dossierIndexing: z.ZodDefault<z.ZodLiteral<"none">>;
}, "strict", z.ZodTypeAny, {
    coordinatorAgentId: string;
    readyTriggerId: string;
    readyColumnId: string;
    crmRegistryEntryIds: string[];
    crmReadRegistryEntryIds: string[];
    localOnly: true;
    dossierIndexing: "none";
}, {
    coordinatorAgentId: string;
    readyTriggerId: string;
    readyColumnId: string;
    crmRegistryEntryIds: string[];
    crmReadRegistryEntryIds: string[];
    localOnly?: true | undefined;
    dossierIndexing?: "none" | undefined;
}>, {
    coordinatorAgentId: string;
    readyTriggerId: string;
    readyColumnId: string;
    crmRegistryEntryIds: string[];
    crmReadRegistryEntryIds: string[];
    localOnly: true;
    dossierIndexing: "none";
}, {
    coordinatorAgentId: string;
    readyTriggerId: string;
    readyColumnId: string;
    crmRegistryEntryIds: string[];
    crmReadRegistryEntryIds: string[];
    localOnly?: true | undefined;
    dossierIndexing?: "none" | undefined;
}>;
export type BoardResearchPolicy = z.infer<typeof BoardResearchPolicySchema>;
/** Server-only explicit sponsorship, independent of ordinary rule authorship. */
export declare const BoardResearchAuthorizationSchema: z.ZodObject<{
    id: z.ZodString;
    organizationId: z.ZodString;
    teamId: z.ZodString;
    projectId: z.ZodString;
    boardId: z.ZodString;
    researcherAgentId: z.ZodString;
    ruleDigest: z.ZodString;
    origin: any;
    policy: z.ZodEffects<z.ZodObject<{
        coordinatorAgentId: z.ZodString;
        readyTriggerId: z.ZodString;
        readyColumnId: z.ZodString;
        crmRegistryEntryIds: z.ZodEffects<z.ZodArray<z.ZodString, "many">, string[], string[]>;
        crmReadRegistryEntryIds: z.ZodArray<z.ZodString, "many">;
        localOnly: z.ZodDefault<z.ZodLiteral<true>>;
        dossierIndexing: z.ZodDefault<z.ZodLiteral<"none">>;
    }, "strict", z.ZodTypeAny, {
        coordinatorAgentId: string;
        readyTriggerId: string;
        readyColumnId: string;
        crmRegistryEntryIds: string[];
        crmReadRegistryEntryIds: string[];
        localOnly: true;
        dossierIndexing: "none";
    }, {
        coordinatorAgentId: string;
        readyTriggerId: string;
        readyColumnId: string;
        crmRegistryEntryIds: string[];
        crmReadRegistryEntryIds: string[];
        localOnly?: true | undefined;
        dossierIndexing?: "none" | undefined;
    }>, {
        coordinatorAgentId: string;
        readyTriggerId: string;
        readyColumnId: string;
        crmRegistryEntryIds: string[];
        crmReadRegistryEntryIds: string[];
        localOnly: true;
        dossierIndexing: "none";
    }, {
        coordinatorAgentId: string;
        readyTriggerId: string;
        readyColumnId: string;
        crmRegistryEntryIds: string[];
        crmReadRegistryEntryIds: string[];
        localOnly?: true | undefined;
        dossierIndexing?: "none" | undefined;
    }>;
    fingerprints: z.ZodRecord<z.ZodString, z.ZodString>;
}, "strict", z.ZodTypeAny, {
    [x: string]: any;
    id?: unknown;
    organizationId?: unknown;
    teamId?: unknown;
    projectId?: unknown;
    boardId?: unknown;
    researcherAgentId?: unknown;
    ruleDigest?: unknown;
    origin?: unknown;
    policy?: unknown;
    fingerprints?: unknown;
}, {
    [x: string]: any;
    id?: unknown;
    organizationId?: unknown;
    teamId?: unknown;
    projectId?: unknown;
    boardId?: unknown;
    researcherAgentId?: unknown;
    ruleDigest?: unknown;
    origin?: unknown;
    policy?: unknown;
    fingerprints?: unknown;
}>;
export type BoardResearchAuthorization = z.infer<typeof BoardResearchAuthorizationSchema>;
/** Readiness is an explicit persisted handoff, never an inference stop signal. */
export declare const BoardResearchReadyInputSchema: z.ZodObject<{
    ticketId: z.ZodString;
    dossierPageId: z.ZodString;
    dossierVersionId: z.ZodString;
    crmReadbackEffectIds: z.ZodArray<z.ZodString, "many">;
    crmReferences: z.ZodArray<z.ZodObject<{
        readbackEffectId: z.ZodString;
        recordId: z.ZodString;
        dossierLinkId: z.ZodString;
        recordUrl: z.ZodString;
    }, "strict", z.ZodTypeAny, {
        recordId: string;
        readbackEffectId: string;
        dossierLinkId: string;
        recordUrl: string;
    }, {
        recordId: string;
        readbackEffectId: string;
        dossierLinkId: string;
        recordUrl: string;
    }>, "many">;
    sourceLinks: z.ZodArray<z.ZodString, "many">;
    disposition: z.ZodEnum<["contact", "defer", "reject"]>;
    reason: z.ZodString;
}, "strict", z.ZodTypeAny, {
    reason: string;
    ticketId: string;
    dossierPageId: string;
    dossierVersionId: string;
    crmReadbackEffectIds: string[];
    crmReferences: {
        recordId: string;
        readbackEffectId: string;
        dossierLinkId: string;
        recordUrl: string;
    }[];
    sourceLinks: string[];
    disposition: "contact" | "defer" | "reject";
}, {
    reason: string;
    ticketId: string;
    dossierPageId: string;
    dossierVersionId: string;
    crmReadbackEffectIds: string[];
    crmReferences: {
        recordId: string;
        readbackEffectId: string;
        dossierLinkId: string;
        recordUrl: string;
    }[];
    sourceLinks: string[];
    disposition: "contact" | "defer" | "reject";
}>;
export type BoardResearchReadyInput = z.infer<typeof BoardResearchReadyInputSchema>;
export declare const BOARD_RESEARCH_DISPATCH_TOPIC = "trigger.board-research.dispatch";
export declare const BoardResearchDispatchJobSchema: z.ZodObject<{
    organizationId: z.ZodString;
    triggerId: z.ZodString;
    readyEventId: z.ZodOptional<z.ZodString>;
}, "strict", z.ZodTypeAny, {
    organizationId: string;
    triggerId: string;
    readyEventId?: string | undefined;
}, {
    organizationId: string;
    triggerId: string;
    readyEventId?: string | undefined;
}>;
/** Content-free source proof for this explicit local board lane; no personal/cloud recipient is created. */
export declare const BoardResearchInputAuthoritySchema: z.ZodObject<{
    requestDigest: z.ZodString;
    components: z.ZodArray<z.ZodObject<{
        adapter: z.ZodEnum<["admitted_checkpoint", "assistant_output", "compaction", "completion_review", "conversation", "conversation_update", "direct_prompt", "generated_utility", "global_catalogue", "catalogue_skill", "loop_instruction", "memory", "managed_view", "prepared_action", "prompt_system", "secret_redaction", "steering_message", "tool_images", "tool_result", "wind_down"]>;
        digest: z.ZodString;
        sourceReceipts: z.ZodArray<z.ZodObject<{
            source: z.ZodObject<{
                id: z.ZodString;
                version: z.ZodLiteral<"1">;
                hash: z.ZodString;
            }, "strict", z.ZodTypeAny, {
                id: string;
                version: "1";
                hash: string;
            }, {
                id: string;
                version: "1";
                hash: string;
            }>;
            basis: z.ZodArray<z.ZodObject<{
                scopeType: z.ZodString;
                scopeId: z.ZodString;
            }, "strict", z.ZodTypeAny, {
                scopeType: string;
                scopeId: string;
            }, {
                scopeType: string;
                scopeId: string;
            }>, "many">;
            privateSources: z.ZodArray<z.ZodObject<{
                sourceAuthorUserId: z.ZodNullable<z.ZodString>;
                sourceChannelId: z.ZodString;
            }, "strict", z.ZodTypeAny, {
                sourceAuthorUserId: string | null;
                sourceChannelId: string;
            }, {
                sourceAuthorUserId: string | null;
                sourceChannelId: string;
            }>, "many">;
            versions: z.ZodArray<z.ZodObject<{
                kind: z.ZodEnum<["message", "knowledge_version", "platform_skill_version", "platform_skill_release"]>;
                id: z.ZodString;
                version: z.ZodString;
                hash: z.ZodString;
                disclosureGrantId: z.ZodOptional<z.ZodString>;
                sharedIntoChannelId: z.ZodOptional<z.ZodString>;
                sharedByUserId: z.ZodOptional<z.ZodString>;
            }, "strict", z.ZodTypeAny, {
                id: string;
                kind: "message" | "knowledge_version" | "platform_skill_version" | "platform_skill_release";
                version: string;
                hash: string;
                disclosureGrantId?: string | undefined;
                sharedIntoChannelId?: string | undefined;
                sharedByUserId?: string | undefined;
            }, {
                id: string;
                kind: "message" | "knowledge_version" | "platform_skill_version" | "platform_skill_release";
                version: string;
                hash: string;
                disclosureGrantId?: string | undefined;
                sharedIntoChannelId?: string | undefined;
                sharedByUserId?: string | undefined;
            }>, "many">;
            sharedScopes: z.ZodArray<z.ZodObject<{
                scopeType: z.ZodString;
                scopeId: z.ZodString;
            }, "strict", z.ZodTypeAny, {
                scopeType: string;
                scopeId: string;
            }, {
                scopeType: string;
                scopeId: string;
            }>, "many">;
            goalRevision: z.ZodOptional<z.ZodObject<{
                owner: z.ZodObject<{
                    kind: z.ZodEnum<["outcome_job", "ticket_work"]>;
                    id: z.ZodString;
                }, "strict", z.ZodTypeAny, {
                    id: string;
                    kind: "ticket_work" | "outcome_job";
                }, {
                    id: string;
                    kind: "ticket_work" | "outcome_job";
                }>;
                revision: z.ZodNumber;
                sha256: z.ZodString;
                sourceLineage: z.ZodObject<{
                    sourceRunId: z.ZodString;
                    sourceMessageId: z.ZodString;
                    sourceTaskId: z.ZodOptional<z.ZodString>;
                    sourceTaskRevision: z.ZodOptional<z.ZodString>;
                    basis: z.ZodArray<z.ZodObject<{
                        scopeType: z.ZodString;
                        scopeId: z.ZodString;
                    }, "strict", z.ZodTypeAny, {
                        scopeType: string;
                        scopeId: string;
                    }, {
                        scopeType: string;
                        scopeId: string;
                    }>, "many">;
                    privateSources: z.ZodArray<z.ZodObject<{
                        sourceAuthorUserId: z.ZodNullable<z.ZodString>;
                        sourceChannelId: z.ZodString;
                    }, "strict", z.ZodTypeAny, {
                        sourceAuthorUserId: string | null;
                        sourceChannelId: string;
                    }, {
                        sourceAuthorUserId: string | null;
                        sourceChannelId: string;
                    }>, "many">;
                }, "strict", z.ZodTypeAny, {
                    sourceMessageId: string;
                    sourceRunId: string;
                    basis: {
                        scopeType: string;
                        scopeId: string;
                    }[];
                    privateSources: {
                        sourceAuthorUserId: string | null;
                        sourceChannelId: string;
                    }[];
                    sourceTaskId?: string | undefined;
                    sourceTaskRevision?: string | undefined;
                }, {
                    sourceMessageId: string;
                    sourceRunId: string;
                    basis: {
                        scopeType: string;
                        scopeId: string;
                    }[];
                    privateSources: {
                        sourceAuthorUserId: string | null;
                        sourceChannelId: string;
                    }[];
                    sourceTaskId?: string | undefined;
                    sourceTaskRevision?: string | undefined;
                }>;
            }, "strict", z.ZodTypeAny, {
                revision: number;
                owner: {
                    id: string;
                    kind: "ticket_work" | "outcome_job";
                };
                sha256: string;
                sourceLineage: {
                    sourceMessageId: string;
                    sourceRunId: string;
                    basis: {
                        scopeType: string;
                        scopeId: string;
                    }[];
                    privateSources: {
                        sourceAuthorUserId: string | null;
                        sourceChannelId: string;
                    }[];
                    sourceTaskId?: string | undefined;
                    sourceTaskRevision?: string | undefined;
                };
            }, {
                revision: number;
                owner: {
                    id: string;
                    kind: "ticket_work" | "outcome_job";
                };
                sha256: string;
                sourceLineage: {
                    sourceMessageId: string;
                    sourceRunId: string;
                    basis: {
                        scopeType: string;
                        scopeId: string;
                    }[];
                    privateSources: {
                        sourceAuthorUserId: string | null;
                        sourceChannelId: string;
                    }[];
                    sourceTaskId?: string | undefined;
                    sourceTaskRevision?: string | undefined;
                };
            }>>;
        }, "strict", z.ZodTypeAny, {
            source: {
                id: string;
                version: "1";
                hash: string;
            };
            basis: {
                scopeType: string;
                scopeId: string;
            }[];
            privateSources: {
                sourceAuthorUserId: string | null;
                sourceChannelId: string;
            }[];
            versions: {
                id: string;
                kind: "message" | "knowledge_version" | "platform_skill_version" | "platform_skill_release";
                version: string;
                hash: string;
                disclosureGrantId?: string | undefined;
                sharedIntoChannelId?: string | undefined;
                sharedByUserId?: string | undefined;
            }[];
            sharedScopes: {
                scopeType: string;
                scopeId: string;
            }[];
            goalRevision?: {
                revision: number;
                owner: {
                    id: string;
                    kind: "ticket_work" | "outcome_job";
                };
                sha256: string;
                sourceLineage: {
                    sourceMessageId: string;
                    sourceRunId: string;
                    basis: {
                        scopeType: string;
                        scopeId: string;
                    }[];
                    privateSources: {
                        sourceAuthorUserId: string | null;
                        sourceChannelId: string;
                    }[];
                    sourceTaskId?: string | undefined;
                    sourceTaskRevision?: string | undefined;
                };
            } | undefined;
        }, {
            source: {
                id: string;
                version: "1";
                hash: string;
            };
            basis: {
                scopeType: string;
                scopeId: string;
            }[];
            privateSources: {
                sourceAuthorUserId: string | null;
                sourceChannelId: string;
            }[];
            versions: {
                id: string;
                kind: "message" | "knowledge_version" | "platform_skill_version" | "platform_skill_release";
                version: string;
                hash: string;
                disclosureGrantId?: string | undefined;
                sharedIntoChannelId?: string | undefined;
                sharedByUserId?: string | undefined;
            }[];
            sharedScopes: {
                scopeType: string;
                scopeId: string;
            }[];
            goalRevision?: {
                revision: number;
                owner: {
                    id: string;
                    kind: "ticket_work" | "outcome_job";
                };
                sha256: string;
                sourceLineage: {
                    sourceMessageId: string;
                    sourceRunId: string;
                    basis: {
                        scopeType: string;
                        scopeId: string;
                    }[];
                    privateSources: {
                        sourceAuthorUserId: string | null;
                        sourceChannelId: string;
                    }[];
                    sourceTaskId?: string | undefined;
                    sourceTaskRevision?: string | undefined;
                };
            } | undefined;
        }>, "many">;
    }, "strict", z.ZodTypeAny, {
        adapter: "memory" | "admitted_checkpoint" | "assistant_output" | "compaction" | "completion_review" | "conversation" | "conversation_update" | "direct_prompt" | "generated_utility" | "global_catalogue" | "catalogue_skill" | "loop_instruction" | "managed_view" | "prepared_action" | "prompt_system" | "secret_redaction" | "steering_message" | "tool_images" | "tool_result" | "wind_down";
        digest: string;
        sourceReceipts: {
            source: {
                id: string;
                version: "1";
                hash: string;
            };
            basis: {
                scopeType: string;
                scopeId: string;
            }[];
            privateSources: {
                sourceAuthorUserId: string | null;
                sourceChannelId: string;
            }[];
            versions: {
                id: string;
                kind: "message" | "knowledge_version" | "platform_skill_version" | "platform_skill_release";
                version: string;
                hash: string;
                disclosureGrantId?: string | undefined;
                sharedIntoChannelId?: string | undefined;
                sharedByUserId?: string | undefined;
            }[];
            sharedScopes: {
                scopeType: string;
                scopeId: string;
            }[];
            goalRevision?: {
                revision: number;
                owner: {
                    id: string;
                    kind: "ticket_work" | "outcome_job";
                };
                sha256: string;
                sourceLineage: {
                    sourceMessageId: string;
                    sourceRunId: string;
                    basis: {
                        scopeType: string;
                        scopeId: string;
                    }[];
                    privateSources: {
                        sourceAuthorUserId: string | null;
                        sourceChannelId: string;
                    }[];
                    sourceTaskId?: string | undefined;
                    sourceTaskRevision?: string | undefined;
                };
            } | undefined;
        }[];
    }, {
        adapter: "memory" | "admitted_checkpoint" | "assistant_output" | "compaction" | "completion_review" | "conversation" | "conversation_update" | "direct_prompt" | "generated_utility" | "global_catalogue" | "catalogue_skill" | "loop_instruction" | "managed_view" | "prepared_action" | "prompt_system" | "secret_redaction" | "steering_message" | "tool_images" | "tool_result" | "wind_down";
        digest: string;
        sourceReceipts: {
            source: {
                id: string;
                version: "1";
                hash: string;
            };
            basis: {
                scopeType: string;
                scopeId: string;
            }[];
            privateSources: {
                sourceAuthorUserId: string | null;
                sourceChannelId: string;
            }[];
            versions: {
                id: string;
                kind: "message" | "knowledge_version" | "platform_skill_version" | "platform_skill_release";
                version: string;
                hash: string;
                disclosureGrantId?: string | undefined;
                sharedIntoChannelId?: string | undefined;
                sharedByUserId?: string | undefined;
            }[];
            sharedScopes: {
                scopeType: string;
                scopeId: string;
            }[];
            goalRevision?: {
                revision: number;
                owner: {
                    id: string;
                    kind: "ticket_work" | "outcome_job";
                };
                sha256: string;
                sourceLineage: {
                    sourceMessageId: string;
                    sourceRunId: string;
                    basis: {
                        scopeType: string;
                        scopeId: string;
                    }[];
                    privateSources: {
                        sourceAuthorUserId: string | null;
                        sourceChannelId: string;
                    }[];
                    sourceTaskId?: string | undefined;
                    sourceTaskRevision?: string | undefined;
                };
            } | undefined;
        }[];
    }>, "many">;
    consumedReceipt: z.ZodObject<{
        source: z.ZodObject<{
            id: z.ZodString;
            version: z.ZodLiteral<"1">;
            hash: z.ZodString;
        }, "strict", z.ZodTypeAny, {
            id: string;
            version: "1";
            hash: string;
        }, {
            id: string;
            version: "1";
            hash: string;
        }>;
        basis: z.ZodArray<z.ZodObject<{
            scopeType: z.ZodString;
            scopeId: z.ZodString;
        }, "strict", z.ZodTypeAny, {
            scopeType: string;
            scopeId: string;
        }, {
            scopeType: string;
            scopeId: string;
        }>, "many">;
        privateSources: z.ZodArray<z.ZodObject<{
            sourceAuthorUserId: z.ZodNullable<z.ZodString>;
            sourceChannelId: z.ZodString;
        }, "strict", z.ZodTypeAny, {
            sourceAuthorUserId: string | null;
            sourceChannelId: string;
        }, {
            sourceAuthorUserId: string | null;
            sourceChannelId: string;
        }>, "many">;
        versions: z.ZodArray<z.ZodObject<{
            kind: z.ZodEnum<["message", "knowledge_version", "platform_skill_version", "platform_skill_release"]>;
            id: z.ZodString;
            version: z.ZodString;
            hash: z.ZodString;
            disclosureGrantId: z.ZodOptional<z.ZodString>;
            sharedIntoChannelId: z.ZodOptional<z.ZodString>;
            sharedByUserId: z.ZodOptional<z.ZodString>;
        }, "strict", z.ZodTypeAny, {
            id: string;
            kind: "message" | "knowledge_version" | "platform_skill_version" | "platform_skill_release";
            version: string;
            hash: string;
            disclosureGrantId?: string | undefined;
            sharedIntoChannelId?: string | undefined;
            sharedByUserId?: string | undefined;
        }, {
            id: string;
            kind: "message" | "knowledge_version" | "platform_skill_version" | "platform_skill_release";
            version: string;
            hash: string;
            disclosureGrantId?: string | undefined;
            sharedIntoChannelId?: string | undefined;
            sharedByUserId?: string | undefined;
        }>, "many">;
        sharedScopes: z.ZodArray<z.ZodObject<{
            scopeType: z.ZodString;
            scopeId: z.ZodString;
        }, "strict", z.ZodTypeAny, {
            scopeType: string;
            scopeId: string;
        }, {
            scopeType: string;
            scopeId: string;
        }>, "many">;
        goalRevision: z.ZodOptional<z.ZodObject<{
            owner: z.ZodObject<{
                kind: z.ZodEnum<["outcome_job", "ticket_work"]>;
                id: z.ZodString;
            }, "strict", z.ZodTypeAny, {
                id: string;
                kind: "ticket_work" | "outcome_job";
            }, {
                id: string;
                kind: "ticket_work" | "outcome_job";
            }>;
            revision: z.ZodNumber;
            sha256: z.ZodString;
            sourceLineage: z.ZodObject<{
                sourceRunId: z.ZodString;
                sourceMessageId: z.ZodString;
                sourceTaskId: z.ZodOptional<z.ZodString>;
                sourceTaskRevision: z.ZodOptional<z.ZodString>;
                basis: z.ZodArray<z.ZodObject<{
                    scopeType: z.ZodString;
                    scopeId: z.ZodString;
                }, "strict", z.ZodTypeAny, {
                    scopeType: string;
                    scopeId: string;
                }, {
                    scopeType: string;
                    scopeId: string;
                }>, "many">;
                privateSources: z.ZodArray<z.ZodObject<{
                    sourceAuthorUserId: z.ZodNullable<z.ZodString>;
                    sourceChannelId: z.ZodString;
                }, "strict", z.ZodTypeAny, {
                    sourceAuthorUserId: string | null;
                    sourceChannelId: string;
                }, {
                    sourceAuthorUserId: string | null;
                    sourceChannelId: string;
                }>, "many">;
            }, "strict", z.ZodTypeAny, {
                sourceMessageId: string;
                sourceRunId: string;
                basis: {
                    scopeType: string;
                    scopeId: string;
                }[];
                privateSources: {
                    sourceAuthorUserId: string | null;
                    sourceChannelId: string;
                }[];
                sourceTaskId?: string | undefined;
                sourceTaskRevision?: string | undefined;
            }, {
                sourceMessageId: string;
                sourceRunId: string;
                basis: {
                    scopeType: string;
                    scopeId: string;
                }[];
                privateSources: {
                    sourceAuthorUserId: string | null;
                    sourceChannelId: string;
                }[];
                sourceTaskId?: string | undefined;
                sourceTaskRevision?: string | undefined;
            }>;
        }, "strict", z.ZodTypeAny, {
            revision: number;
            owner: {
                id: string;
                kind: "ticket_work" | "outcome_job";
            };
            sha256: string;
            sourceLineage: {
                sourceMessageId: string;
                sourceRunId: string;
                basis: {
                    scopeType: string;
                    scopeId: string;
                }[];
                privateSources: {
                    sourceAuthorUserId: string | null;
                    sourceChannelId: string;
                }[];
                sourceTaskId?: string | undefined;
                sourceTaskRevision?: string | undefined;
            };
        }, {
            revision: number;
            owner: {
                id: string;
                kind: "ticket_work" | "outcome_job";
            };
            sha256: string;
            sourceLineage: {
                sourceMessageId: string;
                sourceRunId: string;
                basis: {
                    scopeType: string;
                    scopeId: string;
                }[];
                privateSources: {
                    sourceAuthorUserId: string | null;
                    sourceChannelId: string;
                }[];
                sourceTaskId?: string | undefined;
                sourceTaskRevision?: string | undefined;
            };
        }>>;
    }, "strict", z.ZodTypeAny, {
        source: {
            id: string;
            version: "1";
            hash: string;
        };
        basis: {
            scopeType: string;
            scopeId: string;
        }[];
        privateSources: {
            sourceAuthorUserId: string | null;
            sourceChannelId: string;
        }[];
        versions: {
            id: string;
            kind: "message" | "knowledge_version" | "platform_skill_version" | "platform_skill_release";
            version: string;
            hash: string;
            disclosureGrantId?: string | undefined;
            sharedIntoChannelId?: string | undefined;
            sharedByUserId?: string | undefined;
        }[];
        sharedScopes: {
            scopeType: string;
            scopeId: string;
        }[];
        goalRevision?: {
            revision: number;
            owner: {
                id: string;
                kind: "ticket_work" | "outcome_job";
            };
            sha256: string;
            sourceLineage: {
                sourceMessageId: string;
                sourceRunId: string;
                basis: {
                    scopeType: string;
                    scopeId: string;
                }[];
                privateSources: {
                    sourceAuthorUserId: string | null;
                    sourceChannelId: string;
                }[];
                sourceTaskId?: string | undefined;
                sourceTaskRevision?: string | undefined;
            };
        } | undefined;
    }, {
        source: {
            id: string;
            version: "1";
            hash: string;
        };
        basis: {
            scopeType: string;
            scopeId: string;
        }[];
        privateSources: {
            sourceAuthorUserId: string | null;
            sourceChannelId: string;
        }[];
        versions: {
            id: string;
            kind: "message" | "knowledge_version" | "platform_skill_version" | "platform_skill_release";
            version: string;
            hash: string;
            disclosureGrantId?: string | undefined;
            sharedIntoChannelId?: string | undefined;
            sharedByUserId?: string | undefined;
        }[];
        sharedScopes: {
            scopeType: string;
            scopeId: string;
        }[];
        goalRevision?: {
            revision: number;
            owner: {
                id: string;
                kind: "ticket_work" | "outcome_job";
            };
            sha256: string;
            sourceLineage: {
                sourceMessageId: string;
                sourceRunId: string;
                basis: {
                    scopeType: string;
                    scopeId: string;
                }[];
                privateSources: {
                    sourceAuthorUserId: string | null;
                    sourceChannelId: string;
                }[];
                sourceTaskId?: string | undefined;
                sourceTaskRevision?: string | undefined;
            };
        } | undefined;
    }>;
    contextReceipts: z.ZodArray<z.ZodObject<{
        source: z.ZodObject<{
            id: z.ZodString;
            version: z.ZodLiteral<"1">;
            hash: z.ZodString;
        }, "strict", z.ZodTypeAny, {
            id: string;
            version: "1";
            hash: string;
        }, {
            id: string;
            version: "1";
            hash: string;
        }>;
        basis: z.ZodArray<z.ZodObject<{
            scopeType: z.ZodString;
            scopeId: z.ZodString;
        }, "strict", z.ZodTypeAny, {
            scopeType: string;
            scopeId: string;
        }, {
            scopeType: string;
            scopeId: string;
        }>, "many">;
        privateSources: z.ZodArray<z.ZodObject<{
            sourceAuthorUserId: z.ZodNullable<z.ZodString>;
            sourceChannelId: z.ZodString;
        }, "strict", z.ZodTypeAny, {
            sourceAuthorUserId: string | null;
            sourceChannelId: string;
        }, {
            sourceAuthorUserId: string | null;
            sourceChannelId: string;
        }>, "many">;
        versions: z.ZodArray<z.ZodObject<{
            kind: z.ZodEnum<["message", "knowledge_version", "platform_skill_version", "platform_skill_release"]>;
            id: z.ZodString;
            version: z.ZodString;
            hash: z.ZodString;
            disclosureGrantId: z.ZodOptional<z.ZodString>;
            sharedIntoChannelId: z.ZodOptional<z.ZodString>;
            sharedByUserId: z.ZodOptional<z.ZodString>;
        }, "strict", z.ZodTypeAny, {
            id: string;
            kind: "message" | "knowledge_version" | "platform_skill_version" | "platform_skill_release";
            version: string;
            hash: string;
            disclosureGrantId?: string | undefined;
            sharedIntoChannelId?: string | undefined;
            sharedByUserId?: string | undefined;
        }, {
            id: string;
            kind: "message" | "knowledge_version" | "platform_skill_version" | "platform_skill_release";
            version: string;
            hash: string;
            disclosureGrantId?: string | undefined;
            sharedIntoChannelId?: string | undefined;
            sharedByUserId?: string | undefined;
        }>, "many">;
        sharedScopes: z.ZodArray<z.ZodObject<{
            scopeType: z.ZodString;
            scopeId: z.ZodString;
        }, "strict", z.ZodTypeAny, {
            scopeType: string;
            scopeId: string;
        }, {
            scopeType: string;
            scopeId: string;
        }>, "many">;
        goalRevision: z.ZodOptional<z.ZodObject<{
            owner: z.ZodObject<{
                kind: z.ZodEnum<["outcome_job", "ticket_work"]>;
                id: z.ZodString;
            }, "strict", z.ZodTypeAny, {
                id: string;
                kind: "ticket_work" | "outcome_job";
            }, {
                id: string;
                kind: "ticket_work" | "outcome_job";
            }>;
            revision: z.ZodNumber;
            sha256: z.ZodString;
            sourceLineage: z.ZodObject<{
                sourceRunId: z.ZodString;
                sourceMessageId: z.ZodString;
                sourceTaskId: z.ZodOptional<z.ZodString>;
                sourceTaskRevision: z.ZodOptional<z.ZodString>;
                basis: z.ZodArray<z.ZodObject<{
                    scopeType: z.ZodString;
                    scopeId: z.ZodString;
                }, "strict", z.ZodTypeAny, {
                    scopeType: string;
                    scopeId: string;
                }, {
                    scopeType: string;
                    scopeId: string;
                }>, "many">;
                privateSources: z.ZodArray<z.ZodObject<{
                    sourceAuthorUserId: z.ZodNullable<z.ZodString>;
                    sourceChannelId: z.ZodString;
                }, "strict", z.ZodTypeAny, {
                    sourceAuthorUserId: string | null;
                    sourceChannelId: string;
                }, {
                    sourceAuthorUserId: string | null;
                    sourceChannelId: string;
                }>, "many">;
            }, "strict", z.ZodTypeAny, {
                sourceMessageId: string;
                sourceRunId: string;
                basis: {
                    scopeType: string;
                    scopeId: string;
                }[];
                privateSources: {
                    sourceAuthorUserId: string | null;
                    sourceChannelId: string;
                }[];
                sourceTaskId?: string | undefined;
                sourceTaskRevision?: string | undefined;
            }, {
                sourceMessageId: string;
                sourceRunId: string;
                basis: {
                    scopeType: string;
                    scopeId: string;
                }[];
                privateSources: {
                    sourceAuthorUserId: string | null;
                    sourceChannelId: string;
                }[];
                sourceTaskId?: string | undefined;
                sourceTaskRevision?: string | undefined;
            }>;
        }, "strict", z.ZodTypeAny, {
            revision: number;
            owner: {
                id: string;
                kind: "ticket_work" | "outcome_job";
            };
            sha256: string;
            sourceLineage: {
                sourceMessageId: string;
                sourceRunId: string;
                basis: {
                    scopeType: string;
                    scopeId: string;
                }[];
                privateSources: {
                    sourceAuthorUserId: string | null;
                    sourceChannelId: string;
                }[];
                sourceTaskId?: string | undefined;
                sourceTaskRevision?: string | undefined;
            };
        }, {
            revision: number;
            owner: {
                id: string;
                kind: "ticket_work" | "outcome_job";
            };
            sha256: string;
            sourceLineage: {
                sourceMessageId: string;
                sourceRunId: string;
                basis: {
                    scopeType: string;
                    scopeId: string;
                }[];
                privateSources: {
                    sourceAuthorUserId: string | null;
                    sourceChannelId: string;
                }[];
                sourceTaskId?: string | undefined;
                sourceTaskRevision?: string | undefined;
            };
        }>>;
    }, "strict", z.ZodTypeAny, {
        source: {
            id: string;
            version: "1";
            hash: string;
        };
        basis: {
            scopeType: string;
            scopeId: string;
        }[];
        privateSources: {
            sourceAuthorUserId: string | null;
            sourceChannelId: string;
        }[];
        versions: {
            id: string;
            kind: "message" | "knowledge_version" | "platform_skill_version" | "platform_skill_release";
            version: string;
            hash: string;
            disclosureGrantId?: string | undefined;
            sharedIntoChannelId?: string | undefined;
            sharedByUserId?: string | undefined;
        }[];
        sharedScopes: {
            scopeType: string;
            scopeId: string;
        }[];
        goalRevision?: {
            revision: number;
            owner: {
                id: string;
                kind: "ticket_work" | "outcome_job";
            };
            sha256: string;
            sourceLineage: {
                sourceMessageId: string;
                sourceRunId: string;
                basis: {
                    scopeType: string;
                    scopeId: string;
                }[];
                privateSources: {
                    sourceAuthorUserId: string | null;
                    sourceChannelId: string;
                }[];
                sourceTaskId?: string | undefined;
                sourceTaskRevision?: string | undefined;
            };
        } | undefined;
    }, {
        source: {
            id: string;
            version: "1";
            hash: string;
        };
        basis: {
            scopeType: string;
            scopeId: string;
        }[];
        privateSources: {
            sourceAuthorUserId: string | null;
            sourceChannelId: string;
        }[];
        versions: {
            id: string;
            kind: "message" | "knowledge_version" | "platform_skill_version" | "platform_skill_release";
            version: string;
            hash: string;
            disclosureGrantId?: string | undefined;
            sharedIntoChannelId?: string | undefined;
            sharedByUserId?: string | undefined;
        }[];
        sharedScopes: {
            scopeType: string;
            scopeId: string;
        }[];
        goalRevision?: {
            revision: number;
            owner: {
                id: string;
                kind: "ticket_work" | "outcome_job";
            };
            sha256: string;
            sourceLineage: {
                sourceMessageId: string;
                sourceRunId: string;
                basis: {
                    scopeType: string;
                    scopeId: string;
                }[];
                privateSources: {
                    sourceAuthorUserId: string | null;
                    sourceChannelId: string;
                }[];
                sourceTaskId?: string | undefined;
                sourceTaskRevision?: string | undefined;
            };
        } | undefined;
    }>, "many">;
} & {
    version: z.ZodLiteral<1>;
    recipient: z.ZodLiteral<"board_research_local">;
    authorizationId: z.ZodString;
    workId: z.ZodString;
}, "strict", z.ZodTypeAny, {
    version: 1;
    workId: string;
    requestDigest: string;
    components: {
        adapter: "memory" | "admitted_checkpoint" | "assistant_output" | "compaction" | "completion_review" | "conversation" | "conversation_update" | "direct_prompt" | "generated_utility" | "global_catalogue" | "catalogue_skill" | "loop_instruction" | "managed_view" | "prepared_action" | "prompt_system" | "secret_redaction" | "steering_message" | "tool_images" | "tool_result" | "wind_down";
        digest: string;
        sourceReceipts: {
            source: {
                id: string;
                version: "1";
                hash: string;
            };
            basis: {
                scopeType: string;
                scopeId: string;
            }[];
            privateSources: {
                sourceAuthorUserId: string | null;
                sourceChannelId: string;
            }[];
            versions: {
                id: string;
                kind: "message" | "knowledge_version" | "platform_skill_version" | "platform_skill_release";
                version: string;
                hash: string;
                disclosureGrantId?: string | undefined;
                sharedIntoChannelId?: string | undefined;
                sharedByUserId?: string | undefined;
            }[];
            sharedScopes: {
                scopeType: string;
                scopeId: string;
            }[];
            goalRevision?: {
                revision: number;
                owner: {
                    id: string;
                    kind: "ticket_work" | "outcome_job";
                };
                sha256: string;
                sourceLineage: {
                    sourceMessageId: string;
                    sourceRunId: string;
                    basis: {
                        scopeType: string;
                        scopeId: string;
                    }[];
                    privateSources: {
                        sourceAuthorUserId: string | null;
                        sourceChannelId: string;
                    }[];
                    sourceTaskId?: string | undefined;
                    sourceTaskRevision?: string | undefined;
                };
            } | undefined;
        }[];
    }[];
    consumedReceipt: {
        source: {
            id: string;
            version: "1";
            hash: string;
        };
        basis: {
            scopeType: string;
            scopeId: string;
        }[];
        privateSources: {
            sourceAuthorUserId: string | null;
            sourceChannelId: string;
        }[];
        versions: {
            id: string;
            kind: "message" | "knowledge_version" | "platform_skill_version" | "platform_skill_release";
            version: string;
            hash: string;
            disclosureGrantId?: string | undefined;
            sharedIntoChannelId?: string | undefined;
            sharedByUserId?: string | undefined;
        }[];
        sharedScopes: {
            scopeType: string;
            scopeId: string;
        }[];
        goalRevision?: {
            revision: number;
            owner: {
                id: string;
                kind: "ticket_work" | "outcome_job";
            };
            sha256: string;
            sourceLineage: {
                sourceMessageId: string;
                sourceRunId: string;
                basis: {
                    scopeType: string;
                    scopeId: string;
                }[];
                privateSources: {
                    sourceAuthorUserId: string | null;
                    sourceChannelId: string;
                }[];
                sourceTaskId?: string | undefined;
                sourceTaskRevision?: string | undefined;
            };
        } | undefined;
    };
    contextReceipts: {
        source: {
            id: string;
            version: "1";
            hash: string;
        };
        basis: {
            scopeType: string;
            scopeId: string;
        }[];
        privateSources: {
            sourceAuthorUserId: string | null;
            sourceChannelId: string;
        }[];
        versions: {
            id: string;
            kind: "message" | "knowledge_version" | "platform_skill_version" | "platform_skill_release";
            version: string;
            hash: string;
            disclosureGrantId?: string | undefined;
            sharedIntoChannelId?: string | undefined;
            sharedByUserId?: string | undefined;
        }[];
        sharedScopes: {
            scopeType: string;
            scopeId: string;
        }[];
        goalRevision?: {
            revision: number;
            owner: {
                id: string;
                kind: "ticket_work" | "outcome_job";
            };
            sha256: string;
            sourceLineage: {
                sourceMessageId: string;
                sourceRunId: string;
                basis: {
                    scopeType: string;
                    scopeId: string;
                }[];
                privateSources: {
                    sourceAuthorUserId: string | null;
                    sourceChannelId: string;
                }[];
                sourceTaskId?: string | undefined;
                sourceTaskRevision?: string | undefined;
            };
        } | undefined;
    }[];
    recipient: "board_research_local";
    authorizationId: string;
}, {
    version: 1;
    workId: string;
    requestDigest: string;
    components: {
        adapter: "memory" | "admitted_checkpoint" | "assistant_output" | "compaction" | "completion_review" | "conversation" | "conversation_update" | "direct_prompt" | "generated_utility" | "global_catalogue" | "catalogue_skill" | "loop_instruction" | "managed_view" | "prepared_action" | "prompt_system" | "secret_redaction" | "steering_message" | "tool_images" | "tool_result" | "wind_down";
        digest: string;
        sourceReceipts: {
            source: {
                id: string;
                version: "1";
                hash: string;
            };
            basis: {
                scopeType: string;
                scopeId: string;
            }[];
            privateSources: {
                sourceAuthorUserId: string | null;
                sourceChannelId: string;
            }[];
            versions: {
                id: string;
                kind: "message" | "knowledge_version" | "platform_skill_version" | "platform_skill_release";
                version: string;
                hash: string;
                disclosureGrantId?: string | undefined;
                sharedIntoChannelId?: string | undefined;
                sharedByUserId?: string | undefined;
            }[];
            sharedScopes: {
                scopeType: string;
                scopeId: string;
            }[];
            goalRevision?: {
                revision: number;
                owner: {
                    id: string;
                    kind: "ticket_work" | "outcome_job";
                };
                sha256: string;
                sourceLineage: {
                    sourceMessageId: string;
                    sourceRunId: string;
                    basis: {
                        scopeType: string;
                        scopeId: string;
                    }[];
                    privateSources: {
                        sourceAuthorUserId: string | null;
                        sourceChannelId: string;
                    }[];
                    sourceTaskId?: string | undefined;
                    sourceTaskRevision?: string | undefined;
                };
            } | undefined;
        }[];
    }[];
    consumedReceipt: {
        source: {
            id: string;
            version: "1";
            hash: string;
        };
        basis: {
            scopeType: string;
            scopeId: string;
        }[];
        privateSources: {
            sourceAuthorUserId: string | null;
            sourceChannelId: string;
        }[];
        versions: {
            id: string;
            kind: "message" | "knowledge_version" | "platform_skill_version" | "platform_skill_release";
            version: string;
            hash: string;
            disclosureGrantId?: string | undefined;
            sharedIntoChannelId?: string | undefined;
            sharedByUserId?: string | undefined;
        }[];
        sharedScopes: {
            scopeType: string;
            scopeId: string;
        }[];
        goalRevision?: {
            revision: number;
            owner: {
                id: string;
                kind: "ticket_work" | "outcome_job";
            };
            sha256: string;
            sourceLineage: {
                sourceMessageId: string;
                sourceRunId: string;
                basis: {
                    scopeType: string;
                    scopeId: string;
                }[];
                privateSources: {
                    sourceAuthorUserId: string | null;
                    sourceChannelId: string;
                }[];
                sourceTaskId?: string | undefined;
                sourceTaskRevision?: string | undefined;
            };
        } | undefined;
    };
    contextReceipts: {
        source: {
            id: string;
            version: "1";
            hash: string;
        };
        basis: {
            scopeType: string;
            scopeId: string;
        }[];
        privateSources: {
            sourceAuthorUserId: string | null;
            sourceChannelId: string;
        }[];
        versions: {
            id: string;
            kind: "message" | "knowledge_version" | "platform_skill_version" | "platform_skill_release";
            version: string;
            hash: string;
            disclosureGrantId?: string | undefined;
            sharedIntoChannelId?: string | undefined;
            sharedByUserId?: string | undefined;
        }[];
        sharedScopes: {
            scopeType: string;
            scopeId: string;
        }[];
        goalRevision?: {
            revision: number;
            owner: {
                id: string;
                kind: "ticket_work" | "outcome_job";
            };
            sha256: string;
            sourceLineage: {
                sourceMessageId: string;
                sourceRunId: string;
                basis: {
                    scopeType: string;
                    scopeId: string;
                }[];
                privateSources: {
                    sourceAuthorUserId: string | null;
                    sourceChannelId: string;
                }[];
                sourceTaskId?: string | undefined;
                sourceTaskRevision?: string | undefined;
            };
        } | undefined;
    }[];
    recipient: "board_research_local";
    authorizationId: string;
}>;
export type BoardResearchInputAuthority = z.infer<typeof BoardResearchInputAuthoritySchema>;
