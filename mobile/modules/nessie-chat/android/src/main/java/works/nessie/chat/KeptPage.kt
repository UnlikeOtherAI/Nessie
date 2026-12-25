package works.nessie.chat

import java.util.UUID

/** A second grant for a route that only its release, or the end of the sign-in or team, retires. */
internal fun NessieChatModule.keep(owner: String, copy: PageCopy, action: (String, String) -> Unit): KeptPage? {
    val route = synchronized(grants) {
        val grant = grants[owner] ?: return null
        val kept = routes.value[owner]?.copy(owner = UUID.randomUUID().toString()) ?: return null
        grants[kept.owner] = NessieChatModule.Grant(grant.origin, grant.scope, grant.token)
        routes.value += kept.owner to kept
        kept
    }
    val session = PageSession(route, copy, { route.owner in routes.value },
        { options, receive -> request(route, options, receive) }, action = action)
    return KeptPage(session) { synchronized(grants) { retire(route.owner) } }
}
