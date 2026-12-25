package works.nessie.chat

import org.json.JSONObject

/** The capability rows one app projects, split by whether a switch can move them. */
internal class AppAccessProjection(tools: List<JSONObject>, connectionIds: List<String>) {
    /** Registry entry id and policy key of each capability an agent holds only when it is allowed. */
    val grantable: List<Pair<String, String>>
    val open: List<String>
    val waiting: Int
    val waitingConnectionId: String?

    init {
        val connections = connectionIds.toSet()
        val own = tools.filter { it.text("mcpInstanceId") in connections }
        val pending = own.filter { it.text("status") == "pending_review" }
        val live = own.filter { it.optBoolean("enabled") && it.text("status") == "active" }
        val (explicit, free) = live.partition { it.optBoolean("requiresExplicitGrant") }
        grantable = explicit.map { it.id to it.text("policyKey") }
        open = free.map { it.text("policyKey") }
        waiting = pending.size
        waitingConnectionId = pending.firstOrNull()?.text("mcpInstanceId")
    }
}

/** One agent's standing with the app. */
internal data class AppAccessRow(
    val id: String,
    val name: String,
    val role: String,
    val assistant: Boolean,
    val managed: Boolean,
    val granted: Int,
    val total: Int,
    val openCount: Int,
    val openUsable: Int,
    val reaches: Boolean,
) {
    /** Whether the switch reads as on. */
    val on: Boolean get() = granted > 0
    val allowed: Boolean get() = granted > 0 || openUsable > 0

    fun summary(session: AdminSession): String {
        if (!managed) return session.adminText("apps.agentAccess.canUseApp")
        if (openCount > 0) {
            return session.adminText(
                "apps.agentAccess.canUseOpen",
                "usable" to granted + openUsable, "total" to total + openCount, "open" to openCount,
            )
        }
        if (granted == 0) return session.adminText("apps.agentAccess.noAccess")
        if (granted < total) {
            return session.adminText("apps.agentAccess.canUseSome", "granted" to granted, "total" to total)
        }
        return if (total == 1) session.adminText("apps.agentAccess.canUseOne")
        else session.adminText("apps.agentAccess.canUseAll", "count" to total)
    }

    fun note(session: AdminSession): String? {
        if (!managed || reaches || (granted == 0 && openUsable == 0)) return null
        return session.adminText("apps.agentAccess.allowedNoAccount")
    }

    companion object {
        /** An agent the server says can use the app, for a viewer or app with no switch. */
        fun observed(agent: JSONObject) = AppAccessRow(
            id = agent.text("agentId"), name = agent.text("name"), role = agent.text("role"), assistant = false,
            managed = false, granted = 0, total = 0, openCount = 0, openUsable = 0, reaches = true,
        )

        /** The personal assistant holds what is not denied; a shared agent holds only what is allowed. */
        fun target(target: JSONObject, projection: AppAccessProjection, reachable: Set<String>): AppAccessRow {
            val policy = target.obj("toolPolicy")
            val personal = target.text("agentKind") == "personal_assistant"
            return AppAccessRow(
                id = target.id, name = target.text("name"), role = target.text("role"), assistant = personal,
                managed = true,
                granted = projection.grantable.count { (_, key) ->
                    if (personal) policy.appsBool(key) != false else policy.appsBool(key) == true
                },
                total = projection.grantable.size, openCount = projection.open.size,
                openUsable = projection.open.count { policy.appsBool(it) != false },
                reaches = target.id in reachable,
            )
        }
    }
}
