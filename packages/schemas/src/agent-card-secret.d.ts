import { z } from 'zod';
/**
 * Where a `secret` block's value is stored. The plaintext is submitted once,
 * placed by its typed connector or dashboard-source credential seam, and never
 * recorded on the card, the message, the audit metadata, or the model's
 * context — only the fact that it was provided, and where it landed.
 *
 * `connector_credential` configures an installed app. A
 * `dashboard_source_credential` configures the HTTPS source the Dashboard
 * Designer just created. Both are Prisma-backed operations which commit with
 * the press.
 *
 * `browserbase_connection` connects a Browserbase account. Its key is probed
 * before the encrypted Browserbase connection row is written, and it never
 * becomes a general vault secret. A personal account belongs to the person who
 * presses the card; a shared team or organisation account remains an owner
 * decision, matching the Settings route.
 *
 * `vault_secret` is the general destination: Secrets, for a credential that
 * belongs to a person or a level of the organisation rather than to one
 * connector. It is the only one whose write is an external HTTP call and so
 * cannot join the press transaction — the vault write is performed first and
 * rolled back if the press does not commit, exactly as `POST /api/secrets`
 * does. The agent names the secret so the form arrives pre-filled; it can never
 * read the value back.
 *
 * `scopeType` decides who the credential serves, so the card tool's
 * description makes an agent state its choice rather than let the `personal`
 * default pass silently. Anything beyond `personal` is refused for anyone but
 * an owner, and a level above may have **locked** the name — the press then
 * fails `SECRET_LOCKED_ABOVE`, the same refusal `POST /api/secrets` makes,
 * because one door cannot write a row the resolver would never consult
 * (`@nessie/schemas` `secret-precedence.ts`).
 */
export declare const AgentCardSecretDestinationSchema: z.ZodUnion<[z.ZodEffects<z.ZodObject<{
    kind: z.ZodLiteral<"vault_secret">;
    /**
     * The environment-variable-style name the form arrives pre-filled
     * with. Same grammar as `POST /api/secrets`, so a card cannot create a
     * secret the Secrets screen would have refused.
     */
    name: z.ZodString;
    description: z.ZodOptional<z.ZodString>;
    provider: z.ZodOptional<z.ZodString>;
    scopeType: z.ZodDefault<z.ZodEnum<["personal", "team", "project", "organization"]>>;
    scopeId: z.ZodOptional<z.ZodString>;
    /**
     * A message in this card's own thread whose stored text still carries
     * the credential — the "take it back out of the context" half.
     *
     * This is what a model-spotted secret needs and the scanner cannot
     * give: an agent that recognises an in-house token format the patterns
     * will never match points at the message, and the press rewrites it.
     * The agent supplies only the id. The replacement text is computed by
     * the server from the value the person actually typed, so an agent can
     * neither choose the new wording nor edit a message by this route.
     */
    redactMessageId: z.ZodOptional<z.ZodString>;
}, "strict", z.ZodTypeAny, {
    kind: "vault_secret";
    name: string;
    scopeType: "team" | "organization" | "project" | "personal";
    provider?: string | undefined;
    description?: string | undefined;
    scopeId?: string | undefined;
    redactMessageId?: string | undefined;
}, {
    kind: "vault_secret";
    name: string;
    provider?: string | undefined;
    description?: string | undefined;
    scopeType?: "team" | "organization" | "project" | "personal" | undefined;
    scopeId?: string | undefined;
    redactMessageId?: string | undefined;
}>, {
    kind: "vault_secret";
    name: string;
    scopeType: "team" | "organization" | "project" | "personal";
    provider?: string | undefined;
    description?: string | undefined;
    scopeId?: string | undefined;
    redactMessageId?: string | undefined;
}, {
    kind: "vault_secret";
    name: string;
    provider?: string | undefined;
    description?: string | undefined;
    scopeType?: "team" | "organization" | "project" | "personal" | undefined;
    scopeId?: string | undefined;
    redactMessageId?: string | undefined;
}>, z.ZodObject<{
    kind: z.ZodLiteral<"connector_credential">;
    instanceId: z.ZodString;
    /** Place on the instance for everyone rather than the presser's own override. */
    shared: z.ZodOptional<z.ZodBoolean>;
}, "strict", z.ZodTypeAny, {
    kind: "connector_credential";
    instanceId: string;
    shared?: boolean | undefined;
}, {
    kind: "connector_credential";
    instanceId: string;
    shared?: boolean | undefined;
}>, z.ZodEffects<z.ZodObject<{
    kind: z.ZodLiteral<"dashboard_source_credential">;
    sourceId: z.ZodString;
    mode: z.ZodEnum<["bearer", "header"]>;
    headerName: z.ZodOptional<z.ZodString>;
}, "strict", z.ZodTypeAny, {
    kind: "dashboard_source_credential";
    mode: "bearer" | "header";
    sourceId: string;
    headerName?: string | undefined;
}, {
    kind: "dashboard_source_credential";
    mode: "bearer" | "header";
    sourceId: string;
    headerName?: string | undefined;
}>, {
    kind: "dashboard_source_credential";
    mode: "bearer" | "header";
    sourceId: string;
    headerName?: string | undefined;
}, {
    kind: "dashboard_source_credential";
    mode: "bearer" | "header";
    sourceId: string;
    headerName?: string | undefined;
}>, z.ZodEffects<z.ZodObject<{
    kind: z.ZodLiteral<"browserbase_connection">;
    /** Defaults to the responder's own Browserbase account. */
    scope: z.ZodDefault<z.ZodEnum<["user", "team", "organization"]>>;
    /** Required only for a team-owned Browserbase account. */
    teamId: z.ZodOptional<z.ZodString>;
}, "strict", z.ZodTypeAny, {
    kind: "browserbase_connection";
    scope: "user" | "team" | "organization";
    teamId?: string | undefined;
}, {
    kind: "browserbase_connection";
    teamId?: string | undefined;
    scope?: "user" | "team" | "organization" | undefined;
}>, {
    kind: "browserbase_connection";
    scope: "user" | "team" | "organization";
    teamId?: string | undefined;
}, {
    kind: "browserbase_connection";
    teamId?: string | undefined;
    scope?: "user" | "team" | "organization" | undefined;
}>, z.ZodObject<{
    kind: z.ZodLiteral<"browser_field">;
    agentBrowserId: z.ZodString;
    /** Scheme, host and port of the page, as the worker read it. */
    origin: z.ZodEffects<z.ZodString, string, string>;
}, "strict", z.ZodTypeAny, {
    kind: "browser_field";
    origin: string;
    agentBrowserId: string;
}, {
    kind: "browser_field";
    origin: string;
    agentBrowserId: string;
}>]>;
export type AgentCardSecretDestination = z.infer<typeof AgentCardSecretDestinationSchema>;
