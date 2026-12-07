import { z } from 'zod';
const DiagramIdSchema = z.string().min(1).max(48).regex(/^[a-zA-Z][a-zA-Z0-9_-]*$/);
const ReadinessSchema = z.enum(['ready', 'needs_setup', 'unverified']);
const DetailSchema = z.string().trim().min(1).max(600);
/** A proposed operating diagram is inert data, never Mermaid code or live configuration. */
const DiagramNodeSchema = z.object({
    id: DiagramIdSchema,
    label: z.string().trim().min(1).max(120),
    kind: z.enum(['agent', 'system', 'trigger']),
    systemScope: z.enum(['internal', 'external']).optional(),
    status: ReadinessSchema,
    /** Evidence for this readiness assessment, or exactly what remains to be checked/setup. */
    detail: DetailSchema,
}).strict().superRefine((node, context) => {
    if ((node.kind === 'system') !== (node.systemScope !== undefined)) {
        context.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['systemScope'],
            message: 'A system must name its internal/external scope; only systems take systemScope.',
        });
    }
});
const DiagramEdgeSchema = z.object({
    from: DiagramIdSchema,
    to: DiagramIdSchema,
    kind: z.enum(['delegation', 'read', 'write', 'sync', 'trigger']),
    label: z.string().trim().min(1).max(120),
    status: ReadinessSchema,
    /** Direction, activation, authority and verified capability or unresolved setup. */
    detail: DetailSchema,
}).strict();
export const AgentCardDiagramSchema = z.object({
    type: z.literal('diagram'),
    nodes: z.array(DiagramNodeSchema).min(1).max(24),
    edges: z.array(DiagramEdgeSchema).max(48),
}).strict().superRefine((diagram, context) => {
    const ids = new Set();
    diagram.nodes.forEach((node, index) => {
        if (ids.has(node.id)) {
            context.addIssue({ code: z.ZodIssueCode.custom, path: ['nodes', index, 'id'], message: 'Duplicate node id.' });
        }
        ids.add(node.id);
    });
    diagram.edges.forEach((edge, index) => {
        for (const end of ['from', 'to']) {
            if (!ids.has(edge[end])) {
                context.addIssue({
                    code: z.ZodIssueCode.custom, path: ['edges', index, end], message: 'An edge must name an existing node.',
                });
            }
        }
    });
});
