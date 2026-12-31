import type { FastifyCorsOptions } from '@fastify/cors'
import type { AgentAccessCredential, VoiceDeviceCredential } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import type { RequestTiming } from '@nessie/runtime'
import type { BillingAccessCheck } from '../lib/billing-access-hook.js'
import type { ProductDelegation } from '../services/product-delegation/service.js'
import type { AuthenticatedRequestState } from '../services/request-admission.js'

declare module 'fastify' {
  interface FastifyInstance {
    /** Per-app UOA billing access gate registered by `registerBillingAccessHook`. */
    checkBillingAccess?: BillingAccessCheck
  }

  interface FastifyContextConfig {
    /**
     * This route's own CORS, read by the API's one `@fastify/cors`
     * registration over its allow-list. Only the public newsletter signup
     * routes set it, to answer the sites a form's snippet is pasted into.
     */
    cors?: FastifyCorsOptions
    public?: boolean
    /** Read-only shell bootstrap needed to reach billing recovery; authentication still applies. */
    billingRecovery?: boolean
    /** This GET has a narrower reader for the person's own agent DM when Admin is closed. */
    directRoomTriggerRead?: boolean
    /** Identity/organisation operations cannot carry selected product scope or read receipts. */
    sessionAuthority?: 'organization' | 'selected-team' | 'billing'
    /**
     * The route only records the caller's own presence (a heartbeat): it is
     * admitted on a held UOA decision like a read (`request-admission.ts`) and
     * is not work the billing gate pauses (`billing-access-hook.ts`). Never set
     * it on a route that changes anything another person can see.
     */
    presenceOnly?: boolean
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
     * This route also accepts the key of another UnlikeOtherAI product, with its two proofs
     * (docs/standards/product-delegation.md). The flag is the scope here too: `POST /mcp` alone sets it.
     */
    productDelegation?: boolean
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
    /** Set by the section hook. No management or other trigger audiences may be used. */
    directRoomTriggersOnly?: true
    /** Populated by `registerGlobalAuthHook` for session-authenticated routes so handlers never re-run admission. */
    authenticatedState?: AuthenticatedRequestState | null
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
    agentCredential?: AgentAccessCredential & { hasAdditionalTeams?: boolean }
    /** Set only when another product made this one call for the person in `actorContext`. */
    productDelegation?: ProductDelegation
    /**
     * Set by the global auth hook, and only there, when the request
     * authenticated with a person's own session token — the web admin, the
     * desktop shell and the phone apps. A ticket change that came through
     * such a request is the only one whose `TaskEvent` origin is `session`,
     * and so the only one that can start or steer an agent's ticket work
     * (`taskEventOriginFor`, docs/standards/ticket-work.md).
     */
    authenticatedWith?: 'session'
    mcpAccessInheritanceEnabled?: boolean
    /** This request's Server-Timing store (`lib/request-timing.ts`); null only before `onRequest`. */
    timing: RequestTiming | null
  }
}
