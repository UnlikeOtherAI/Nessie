import type { OAuthStateStore } from '@nessie/mcp-manage'
import type { AuthorizedActionContext } from '@nessie/schemas'
import type { FastifyReply, FastifyRequest } from 'fastify'
import { bindOutboundOAuth, type OAuthBindingDeps } from './outbound-oauth-binding.js'

/** Bind at the API doorway; provider discovery and saved endpoint/resource authority stay in the existing store. */
export const bindOAuthStateStore = (store: OAuthStateStore, deps: OAuthBindingDeps,
  request: FastifyRequest, reply: FastifyReply, actor: AuthorizedActionContext): OAuthStateStore => ({
  peek: token => store.peek(token), take: token => store.take(token),
  put: async (token, record) => {
    await bindOutboundOAuth(deps, request, reply, actor, token, new URL(record.redirectUri).pathname)
    await store.put(token, record)
  },
})
