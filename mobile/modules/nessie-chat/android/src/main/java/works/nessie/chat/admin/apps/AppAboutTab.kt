package works.nessie.chat

import androidx.compose.runtime.Composable
import androidx.compose.runtime.key
import org.json.JSONObject
import works.nessie.ui.*

/** Overview: what the app carries, who uses it, who publishes it and everything it can do. */
@Composable
internal fun AppAboutTab(session: AdminSession, app: JSONObject, deepCrm: Boolean) {
    val tools = app.obj("capabilities").rows("tools")
    AppsStack {
        NessieSection(title = session.adminText("apps.detail.details")) {
            NessieValueRow(
                session.adminText("apps.detail.capabilityCount"),
                maxOf(tools.size, app.optInt("toolCount")).toString(),
            )
            NessieValueRow(session.adminText("apps.detail.resources"), app.optInt("resourceCount").toString())
            NessieValueRow(session.adminText("apps.detail.prompts"), app.optInt("promptCount").toString())
            NessieValueRow(session.adminText("apps.detail.accountCount"), app.optInt("connectionCount").toString())
        }
        AppAboutAgents(session, app)
        AppAboutProvider(session, app)
        if (deepCrm) {
            AppCrmGroups(session)
        } else {
            AppAboutCapabilities(session, app, tools)
            if (app.text("slug") == "deep-water") AppResearchBlock(session)
            if (app.text("slug") == "xero") AppBooksBlock(session, app)
        }
    }
}

@Composable
private fun AppAboutAgents(session: AdminSession, app: JSONObject) {
    val agents = app.rows("agentsWithAccess")
    if (agents.isEmpty()) return
    NessieSection(title = session.adminText("apps.detail.usedByAgents")) {
        agents.forEach { agent ->
            key(agent.text("agentId")) {
                NessieListRow(
                    agent.text("name"), subtitle = agent.appsText("role"),
                    leading = NessieRowLeading.Avatar(agent.text("name")),
                    accessory = NessieRowAccessory.Chevron,
                    onClick = { session.open("/admin/agents/${segment(agent.text("agentId"))}") },
                )
            }
        }
    }
}

@Composable
private fun AppAboutProvider(session: AdminSession, app: JSONObject) {
    val links = listOf(
        session.adminText("apps.detail.website") to app.text("websiteUrl"),
        session.adminText("apps.detail.documentation") to app.text("documentationUrl"),
        session.adminText("apps.detail.sourceCode") to app.text("repositoryUrl"),
    ).filter { it.second.isNotEmpty() }
    val vendor = app.appsText("vendor")
    if (vendor == null && links.isEmpty()) return
    NessieSection {
        if (vendor != null) NessieValueRow(session.adminText("apps.detail.provider"), vendor)
        links.forEach { (title, url) ->
            key(title) {
                NessieListRow(
                    title, subtitle = url, accessory = NessieRowAccessory.Chevron,
                    onClick = { session.openExternal(url) },
                )
            }
        }
    }
}

@Composable
private fun AppAboutCapabilities(session: AdminSession, app: JSONObject, tools: List<JSONObject>) {
    val closed = app.appsBool("availableForNewConnections") == false
    val connected = app.rows("connections").any { it.text("status") == "connected" }
    val note = when {
        closed -> null
        tools.isEmpty() -> session.adminText("apps.detail.noCapabilities")
        connected -> null
        else -> session.adminText("apps.detail.connectToEnable")
    }
    if (note != null) NessiePageMargin { NessieNotice(note) }
    if (tools.isEmpty()) {
        NessieEmptyState(
            if (closed) session.adminText("apps.catalog.capabilitiesUnavailable")
            else session.adminText("apps.detail.emptyCapabilityList"),
            icon = NessieIconName.Tools,
        )
    } else {
        NessieSection(title = session.adminText("apps.detail.capabilities")) {
            tools.forEach { tool ->
                NessieListRow(tool.text("name"), subtitle = tool.appsText("description"), subtitleLines = 6)
            }
        }
    }
}
