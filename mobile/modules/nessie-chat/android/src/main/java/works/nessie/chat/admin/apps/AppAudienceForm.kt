package works.nessie.chat

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import kotlinx.coroutines.CancellationException
import org.json.JSONObject
import works.nessie.ui.*

/** Who a connection is for, as it is chosen. */
internal data class AppAudienceDraft(
    val choice: String = "user",
    val scopeId: String = "",
    val userIds: List<String> = emptyList(),
    val projectIds: List<String> = emptyList(),
    val allProjects: Boolean = false,
) {
    val ready: Boolean
        get() = if (choice == "custom") {
            userIds.isNotEmpty() || projectIds.isNotEmpty() || allProjects
        } else {
            choice == "user" || choice == "team" || scopeId.isNotEmpty()
        }

    fun custom(): JSONObject = appsBody(
        "userIds" to appsArray(userIds), "projectIds" to appsArray(projectIds), "allProjects" to allProjects,
    )
}

/** The audience choice with its consequence, the channel or project it names, or the people and projects. */
@Composable
internal fun AppAudienceForm(session: AdminSession, draft: AppAudienceDraft, onChange: (AppAudienceDraft) -> Unit) {
    var channels by remember { mutableStateOf(emptyList<JSONObject>()) }
    var projects by remember { mutableStateOf(emptyList<JSONObject>()) }
    var users by remember { mutableStateOf(emptyList<JSONObject>()) }
    var failed by remember { mutableStateOf(false) }
    var search by remember { mutableStateOf("") }
    LaunchedEffect(draft.choice) {
        failed = false
        try {
            if (draft.choice == "channel" && channels.isEmpty()) {
                channels = session.envelope("/api/v1/messaging/channels").rows("data")
            }
            if ((draft.choice == "project" || draft.choice == "custom") && projects.isEmpty()) {
                projects = session.envelope("/api/v1/tasks/projects").rows("data")
            }
            if (draft.choice == "custom" && users.isEmpty()) {
                users = session.envelope("/api/v1/identity/users").rows("data")
            }
        } catch (error: CancellationException) {
            throw error
        } catch (_: Exception) {
            failed = true
        }
    }
    val targets = if (draft.choice == "channel") channels else projects
    val project = draft.choice == "project"
    AppsStack {
        NessiePageMargin {
            val title = session.adminText("apps.connect.chooseAudience")
            NessieFormField(title) {
                NessieSelect(
                    title, draft.choice, { onChange(draft.copy(choice = it, scopeId = "")) },
                    listOf(
                        NessieOption("user", session.adminText("apps.connect.justYou")),
                        NessieOption("team", session.adminText("apps.connect.team")),
                        NessieOption("channel", session.adminText("apps.connect.channel")),
                        NessieOption("project", session.adminText("apps.connect.project")),
                        NessieOption("custom", session.adminText("apps.audience.custom")),
                    ),
                )
            }
        }
        if (project || draft.choice == "channel") {
            val title = if (project) session.adminText("apps.connect.chooseProject")
            else session.adminText("apps.connect.chooseChannel")
            NessiePageMargin {
                NessieFormField(title) {
                    NessieSelect(
                        title, draft.scopeId, { onChange(draft.copy(scopeId = it)) },
                        listOf(NessieOption("", title)) + targets.map { NessieOption(it.id, appsLabel(it)) },
                    )
                }
            }
            if (failed) {
                AppsFailure(
                    if (project) session.adminText("apps.connect.projectError")
                    else session.adminText("apps.connect.channelError"),
                )
            }
        }
        val name = targets.firstOrNull { it.id == draft.scopeId }?.let(::appsLabel).orEmpty()
        AppsProse(appAudienceConsequence(session, draft.choice, name))
        if (draft.choice == "custom") {
            NessiePageMargin {
                NessieSearchField(
                    search, { search = it }, placeholder = session.adminText("apps.audience.search"),
                )
            }
            if (failed) AppsFailure(session.adminText("apps.audience.loadError"))
            AppAudienceRecipients(session, draft, users, projects, search.trim(), onChange)
        }
    }
}

private fun appAudienceConsequence(session: AdminSession, choice: String, name: String): String = when (choice) {
    "user" -> session.adminText("apps.connect.userScope")
    "custom" -> session.adminText("apps.audience.help")
    "team" -> session.adminText("apps.connect.teamScope")
    "project" ->
        if (name.isEmpty()) session.adminText("apps.connect.selectProject")
        else session.adminText("apps.connect.scopeNamedProject", "scope" to name)
    else ->
        if (name.isEmpty()) session.adminText("apps.connect.selectChannel")
        else session.adminText("apps.connect.scopeNamedChannel", "scope" to name)
}

private fun <T> List<T>.toggled(value: T): List<T> = if (value in this) this - value else this + value

@Composable
private fun AppAudienceRecipients(
    session: AdminSession, draft: AppAudienceDraft, users: List<JSONObject>, projects: List<JSONObject>,
    typed: String, onChange: (AppAudienceDraft) -> Unit,
) {
    val everyone = listOf("all" to session.adminText("apps.audience.allProjects")) +
        users.filter { it.appsText("deactivatedAt") == null }.map {
            val name = it.appsText("displayName") ?: it.appsText("email")
                ?: session.adminText("apps.audience.memberReference", "id" to it.id)
            "user:${it.id}" to name
        } +
        projects.map {
            "project:${it.id}" to session.adminText("apps.audience.projectName", "name" to appsLabel(it))
        }
    val chosen = draft.userIds.map { "user:$it" } + draft.projectIds.map { "project:$it" } +
        (if (draft.allProjects) listOf("all") else emptyList())
    val others = everyone.filter { (value, name) ->
        value !in chosen && (typed.isEmpty() || name.contains(typed, ignoreCase = true))
    }
    fun toggle(value: String) {
        onChange(
            when {
                value == "all" -> draft.copy(allProjects = !draft.allProjects)
                value.startsWith("user:") -> draft.copy(userIds = draft.userIds.toggled(value.drop(5)))
                else -> draft.copy(projectIds = draft.projectIds.toggled(value.drop(8)))
            },
        )
    }
    NessieSection(title = session.adminText("apps.audience.address")) {
        chosen.forEach { value ->
            key(value) {
                NessieChoiceRow(
                    everyone.firstOrNull { it.first == value }?.second
                        ?: session.adminText("apps.audience.unavailable"),
                    true, { toggle(value) }, kind = NessieChoiceKind.Multiple,
                )
            }
        }
        others.take(30).forEach { (value, name) ->
            key(value) { NessieChoiceRow(name, false, { toggle(value) }, kind = NessieChoiceKind.Multiple) }
        }
    }
}
