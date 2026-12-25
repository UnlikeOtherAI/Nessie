package works.nessie.chat

import androidx.compose.foundation.layout.Row
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.*

private val adminWorkSections = listOf(
    "channels", "comms", "finance", "projects", "dev", "knowledge", "admin", "search",
)

private data class AdminSectionEntry(val id: String, val name: String)

private fun adminSectionName(session: AdminSession, id: String): String = when (id) {
    "channels" -> session.adminText("shell.navigation.channels")
    "comms" -> session.adminText("shell.navigation.comms")
    "projects" -> session.adminText("shell.navigation.projects")
    "finance" -> session.adminText("shell.navigation.finance")
    "dev" -> session.adminText("shell.navigation.dev")
    "knowledge" -> session.adminText("shell.navigation.knowledgeRail")
    "admin" -> session.adminText("shell.navigation.admin")
    else -> session.adminText("shell.navigation.search")
}

private fun adminSectionEnabled(session: AdminSession, id: String): Boolean {
    val allowed = session.viewer.allowedSections
    return allowed.isEmpty() || id == "knowledge" || id == "channels" || id == "search" || id in allowed
}

private fun adminSectionEntries(
    session: AdminSession, order: List<String>, projects: List<JSONObject>,
): List<AdminSectionEntry> {
    val known = LinkedHashMap<String, String>()
    adminWorkSections.filter { adminSectionEnabled(session, it) }
        .forEach { known[it] = adminSectionName(session, it) }
    if (adminSectionEnabled(session, "projects")) {
        projects.filter { "project:" + it.id in order }
            .forEach { known["project:" + it.id] = it.text("name") }
    }
    val natural = known.keys.toList()
    return (order + natural).mapNotNull { id -> known.remove(id)?.let { AdminSectionEntry(id, it) } }
}

/** Hidden rollout sections keep their saved places when the visible rows move. */
private fun adminRetained(ids: List<String>, order: List<String>): List<String> =
    order.ifEmpty { ids }.filter { !it.startsWith("project:") || it in ids }

private fun adminMoved(ids: List<String>, order: List<String>, from: Int, to: Int): List<String> {
    val next = ids.toMutableList()
    next.add(to, next.removeAt(from))
    val remaining = ArrayDeque(next)
    val full = adminRetained(ids, order).toMutableList()
    ids.forEach { if (it !in full) full.add(it) }
    val merged = full.map { if (it in ids && remaining.isNotEmpty()) remaining.removeFirst() else it }
    return merged + remaining
}

/** The order of the person's sections and the projects they keep as shortcuts. */
@Composable
internal fun AdminAppearanceSections(session: AdminSession, parentVersion: Int) {
    val actions = rememberActions()
    var adding by remember { mutableStateOf(false) }

    fun save(next: List<String>) {
        actions.adminSave(session, "order", session.adminText("settings.appearance.sections.saveFailed")) {
            val body = JSONObject().put("teamId", session.viewer.teamId).put("order", JSONArray(next))
            session.patch("/api/auth/me/navigation-sections", body)
            session.refreshSession()
        }
    }

    AdminPersonalHint(session.adminText("settings.appearance.sections.description"))
    AdminPersonalLoad(
        session, "admin-sections", actions.version + parentVersion,
        load = {
            session.get("/api/auth/me").obj("user").obj("preferences") to
                adminPersonalList(session, "/api/v1/tasks/projects")
        },
        failure = session.adminText("settings.appearance.sections.loadFailed"),
    ) { (preferences, projects) ->
        val saved = preferences.obj("navigationSections").optJSONArray(session.viewer.teamId)
        val order = (0 until (saved?.length() ?: 0)).map { saved?.optString(it).orEmpty() }
        val rows = adminSectionEntries(session, order, projects)
        val ids = rows.map { it.id }
        NessieSection {
            rows.forEachIndexed { index, entry ->
                key(entry.id) { AdminSectionRow(session, entry, index, ids, order, ::save) }
            }
        }
        if (adminSectionEnabled(session, "projects")) {
            val available = projects.filter { it.text("archivedAt").isEmpty() && "project:" + it.id !in ids }
            AdminPersonalButtons {
                NessieButton(
                    session.adminText("settings.appearance.sections.addProject"), { adding = true },
                    icon = NessieIconName.Plus)
            }
            NessieSelectSheet(
                session.adminText("settings.appearance.sections.searchProjects"), adding, { adding = false },
                available.map { NessieOption(it.id, it.text("name")) },
                session.adminText("settings.appearance.sections.noProjects"), null as String?,
            ) { chosen ->
                val next = adminRetained(ids, order).toMutableList()
                if ("project:$chosen" !in next) next.add("project:$chosen")
                save(next)
            }
            if (available.isEmpty()) {
                AdminPersonalHint(session.adminText("settings.appearance.sections.allProjectsAdded"))
            }
        }
    }
    AdminPersonalProblem(actions.error)
}

@Composable
private fun AdminSectionRow(
    session: AdminSession, entry: AdminSectionEntry, index: Int, ids: List<String>, order: List<String>,
    save: (List<String>) -> Unit,
) {
    val items = buildList {
        add(NessieMenuItem(
            session.adminText("settings.appearance.sections.moveUp", "name" to entry.name),
            NessieIconName.ArrowUp, enabled = index > 0,
        ) { save(adminMoved(ids, order, index, index - 1)) })
        add(NessieMenuItem(
            session.adminText("settings.appearance.sections.moveDown", "name" to entry.name),
            NessieIconName.ArrowDown, enabled = index < ids.size - 1,
        ) { save(adminMoved(ids, order, index, index + 1)) })
        if (entry.id.startsWith("project:")) {
            add(NessieMenuItem(
                session.adminText("settings.appearance.sections.remove", "name" to entry.name),
                NessieIconName.Close, destructive = true,
            ) { save(adminRetained(ids, order).filter { it != entry.id }) })
        }
    }
    Row(verticalAlignment = Alignment.CenterVertically) {
        NessieListRow(entry.name, modifier = Modifier.weight(1f))
        NessieMoreButton(listOf(items))
    }
}
