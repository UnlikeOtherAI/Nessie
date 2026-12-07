import { z } from 'zod';
/** Content-free lineage captured by a trusted source adapter; never a model-authored grant. */
export declare const PersonalInputSourceReceiptSchema: z.ZodObject<{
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
export declare const PersonalProviderInputAdapterSchema: z.ZodEnum<["admitted_checkpoint", "assistant_output", "compaction", "completion_review", "conversation", "conversation_update", "direct_prompt", "generated_utility", "global_catalogue", "catalogue_skill", "loop_instruction", "memory", "managed_view", "prepared_action", "prompt_system", "secret_redaction", "steering_message", "tool_images", "tool_result", "wind_down"]>;
/** Immutable per-attempt authority metadata, kept separately from the encrypted request bytes. */
export declare const ProviderInputSourceAuthoritySchema: z.ZodObject<{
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
}, "strict", z.ZodTypeAny, {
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
}, {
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
}>;
export declare const PersonalInferenceInputAuthoritySchema: z.ZodObject<{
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
    recipient: z.ZodLiteral<"openai_cloud">;
}, "strict", z.ZodTypeAny, {
    version: 1;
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
    recipient: "openai_cloud";
}, {
    version: 1;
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
    recipient: "openai_cloud";
}>;
export type PersonalInferenceInputAuthority = z.infer<typeof PersonalInferenceInputAuthoritySchema>;
export type PersonalInputSourceReceipt = z.infer<typeof PersonalInputSourceReceiptSchema>;
