package works.nessie.chat

/** Where one integration can be connected from, per scope. */
internal data class AppsIntegrationWay(val scope: String, val path: String?)

/** The services corporate teams connect, each with every way it can be connected. */
internal data class AppsIntegration(val slug: String, val purpose: String, val ways: List<AppsIntegrationWay>) {
    val tickets: Boolean get() = slug in listOf("jira", "linear", "github", "trello")

    /** Research, local models and memory are switched on, not signed in to: none has accounts to list. */
    val hasAccounts: Boolean get() = slug !in listOf("deep-water", "local-ai", "memory")

    fun name(session: AdminSession): String = when (slug) {
        "jira" -> "Jira"
        "linear" -> "Linear"
        "github" -> "GitHub"
        "trello" -> "Trello"
        else -> session.adminText("settingsConnections.integrations.services.${slug}.name")
    }

    fun sentence(session: AdminSession, scope: String): String {
        val service = "service" to name(session)
        if (tickets) {
            return session.adminText("settingsConnections.integrations.services.tickets.${scope}", service)
        }
        return session.adminText("settingsConnections.integrations.services.${slug}.${scope}", service)
    }

    fun about(session: AdminSession, slackPosting: Boolean): String {
        if (tickets) {
            return session.adminText(
                "settingsConnections.integrations.services.tickets.about", "service" to name(session),
            )
        }
        if (slug == "slack" && !slackPosting) {
            return session.adminText("settingsConnections.integrations.services.slack.aboutPostingOff")
        }
        return session.adminText("settingsConnections.integrations.services.${slug}.about")
    }

    fun communityNote(session: AdminSession): String? {
        if (tickets) {
            return session.adminText(
                "settingsConnections.integrations.services.tickets.community", "service" to name(session),
            )
        }
        if (slug !in listOf("google-workspace", "microsoft-365", "slack")) return null
        return session.adminText("settingsConnections.integrations.services.${slug}.community")
    }

    companion object {
        private fun entry(
            slug: String, purpose: String, you: String? = null, project: String? = null, company: String? = null,
        ) = AppsIntegration(
            slug, purpose,
            listOf(
                AppsIntegrationWay("you", you), AppsIntegrationWay("project", project),
                AppsIntegrationWay("company", company),
            ),
        )

        fun find(slug: String): AppsIntegration? {
            val connections = "/admin/connections"
            return when (slug) {
                "cloud-browser" -> entry(slug, "Browsers", company = connections)
                "deep-water" -> entry(slug, "Research")
                "jira", "linear", "github", "trello" -> entry(slug, "Tickets and code", project = "/projects")
                "google-workspace", "microsoft-365" -> entry(slug, "Mail and calendar", company = connections)
                "local-ai" -> entry(slug, "AI", company = "/admin/models")
                "memory" -> entry(slug, "AI", you = "/admin/agents")
                "slack" -> entry(slug, "Chat")
                else -> null
            }
        }
    }
}
