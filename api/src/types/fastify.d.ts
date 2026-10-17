import type { AgentAccessCredential, VoiceDeviceCredential } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'

declare module 'fastify' {
  interface FastifyContextConfig {
    public?: boolean
    /** Identity/organisation operations cannot carry selected product scope or read receipts. */
    sessionAuthority?: 'organization' | 'selected-team'
    /** Finite read only: reuse admission's exact UOA response until onResponse. */
    reuseUoaRead?: boolean
    /**
     * This route also accepts the voice-scoped device credential.
     *
     * Nessie has no generic route-scoping machinery, so the scope *is* this
     * flag: a credential the native app holds during a call reaches exactly
     * the routes that opt in, and every other route rejects it the way it
     * rejects any unknown bearer. Declared per route rather than by path
     * prefix, so widening the scope is a visible edit at the route itself.
     */
    voiceCredential?: boolean
    /**
     * This route also accepts an agent access credential (`nag1_`).
     *
     * Same mechanism and same reason as `voiceCredential`: the flag IS the
     * scope. A credential an agent holds reaches exactly the routes that opt
     * in — in practice the MCP endpoint — and every other route rejects it,
     * so lending an agent a foothold never quietly lends it the whole API.
     */
    agentCredential?: boolean
    /**
     * `false` leaves the route to answer CORS itself: `@fastify/cors` skips a
     * route whose config says so (its per-route override). The website chat's
     * public family (`/api/widget/v1/*`) admits a page by the widget's own
     * Allowed websites, which the API-wide admin-origin policy cannot know.
     */
    cors?: false
  }

  interface FastifyRequest {
    actorContext: AuthorizedActionContext | null
    /** Fresh /org/me team bindings for this HTTP request only; never persisted with action context. */
    uoaTeamIds?: string[]
    /** Bound organization ID verified by the same live /org/me request. */
    uoaOrganizationId?: string
    /**
     * Set only when the request authenticated with a voice device credential.
     * A route that must behave differently for the phone reads this; a route
     * that does not care sees an ordinary actor context either way.
     */
    voiceCredential?: VoiceDeviceCredential
    /**
     * Set only when the request authenticated with an agent access credential.
     * The MCP endpoint reads its `scopes` to decide which tools it may run;
     * the actor context beside it is an ordinary one for the granting human.
     */
    agentCredential?: AgentAccessCredential
    /**
     * Set by the global auth hook, and only there, when the request
     * authenticated with a person's own session token — the web admin, the
     * desktop shell and the phone apps. A ticket change that came through
     * such a request is the only one whose `TaskEvent` origin is `session`,
     * and so the only one that can start or steer an agent's ticket work
     * (`taskEventOriginFor`, docs/standards/ticket-work.md).
     */
    authenticatedWith?: 'session'
  }
}
