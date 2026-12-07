import { z } from 'zod';
export declare const AgentCardDiagramSchema: z.ZodEffects<z.ZodObject<{
    type: z.ZodLiteral<"diagram">;
    nodes: z.ZodArray<z.ZodEffects<z.ZodObject<{
        id: z.ZodString;
        label: z.ZodString;
        kind: z.ZodEnum<["agent", "system", "trigger"]>;
        systemScope: z.ZodOptional<z.ZodEnum<["internal", "external"]>>;
        status: z.ZodEnum<["ready", "needs_setup", "unverified"]>;
        /** Evidence for this readiness assessment, or exactly what remains to be checked/setup. */
        detail: z.ZodString;
    }, "strict", z.ZodTypeAny, {
        status: "ready" | "unverified" | "needs_setup";
        label: string;
        id: string;
        kind: "agent" | "system" | "trigger";
        detail: string;
        systemScope?: "internal" | "external" | undefined;
    }, {
        status: "ready" | "unverified" | "needs_setup";
        label: string;
        id: string;
        kind: "agent" | "system" | "trigger";
        detail: string;
        systemScope?: "internal" | "external" | undefined;
    }>, {
        status: "ready" | "unverified" | "needs_setup";
        label: string;
        id: string;
        kind: "agent" | "system" | "trigger";
        detail: string;
        systemScope?: "internal" | "external" | undefined;
    }, {
        status: "ready" | "unverified" | "needs_setup";
        label: string;
        id: string;
        kind: "agent" | "system" | "trigger";
        detail: string;
        systemScope?: "internal" | "external" | undefined;
    }>, "many">;
    edges: z.ZodArray<z.ZodObject<{
        from: z.ZodString;
        to: z.ZodString;
        kind: z.ZodEnum<["delegation", "read", "write", "sync", "trigger"]>;
        label: z.ZodString;
        status: z.ZodEnum<["ready", "needs_setup", "unverified"]>;
        /** Direction, activation, authority and verified capability or unresolved setup. */
        detail: z.ZodString;
    }, "strict", z.ZodTypeAny, {
        status: "ready" | "unverified" | "needs_setup";
        label: string;
        kind: "sync" | "trigger" | "delegation" | "read" | "write";
        detail: string;
        from: string;
        to: string;
    }, {
        status: "ready" | "unverified" | "needs_setup";
        label: string;
        kind: "sync" | "trigger" | "delegation" | "read" | "write";
        detail: string;
        from: string;
        to: string;
    }>, "many">;
}, "strict", z.ZodTypeAny, {
    type: "diagram";
    nodes: {
        status: "ready" | "unverified" | "needs_setup";
        label: string;
        id: string;
        kind: "agent" | "system" | "trigger";
        detail: string;
        systemScope?: "internal" | "external" | undefined;
    }[];
    edges: {
        status: "ready" | "unverified" | "needs_setup";
        label: string;
        kind: "sync" | "trigger" | "delegation" | "read" | "write";
        detail: string;
        from: string;
        to: string;
    }[];
}, {
    type: "diagram";
    nodes: {
        status: "ready" | "unverified" | "needs_setup";
        label: string;
        id: string;
        kind: "agent" | "system" | "trigger";
        detail: string;
        systemScope?: "internal" | "external" | undefined;
    }[];
    edges: {
        status: "ready" | "unverified" | "needs_setup";
        label: string;
        kind: "sync" | "trigger" | "delegation" | "read" | "write";
        detail: string;
        from: string;
        to: string;
    }[];
}>, {
    type: "diagram";
    nodes: {
        status: "ready" | "unverified" | "needs_setup";
        label: string;
        id: string;
        kind: "agent" | "system" | "trigger";
        detail: string;
        systemScope?: "internal" | "external" | undefined;
    }[];
    edges: {
        status: "ready" | "unverified" | "needs_setup";
        label: string;
        kind: "sync" | "trigger" | "delegation" | "read" | "write";
        detail: string;
        from: string;
        to: string;
    }[];
}, {
    type: "diagram";
    nodes: {
        status: "ready" | "unverified" | "needs_setup";
        label: string;
        id: string;
        kind: "agent" | "system" | "trigger";
        detail: string;
        systemScope?: "internal" | "external" | undefined;
    }[];
    edges: {
        status: "ready" | "unverified" | "needs_setup";
        label: string;
        kind: "sync" | "trigger" | "delegation" | "read" | "write";
        detail: string;
        from: string;
        to: string;
    }[];
}>;
export type AgentCardDiagram = z.infer<typeof AgentCardDiagramSchema>;
