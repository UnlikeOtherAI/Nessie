package works.nessie.chat

import androidx.compose.foundation.layout.Row
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import org.json.JSONObject
import works.nessie.ui.*

/** The People tab: the whole team, named people and projects that may use one computer. */
@Composable
internal fun AdminComputerPeople(session: AdminSession, data: AdminComputerData, actions: PageActions) {
    var users by remember { mutableStateOf(emptyList<JSONObject>()) }
    LaunchedEffect(data.id) {
        users = adminComputerOptional { session.computerRows("/api/v1/identity/users") }.orEmpty()
    }
    NessieSection {
        NessieListRow(
            session.adminText("computerPage.people.title"),
            subtitle = if (data.canManage) session.adminText("computerPage.people.description")
            else session.adminText("computerPage.people.adminsOnly"),
            subtitleLines = 12,
        )
    }
    val sharing = data.sharing
    if (!data.canManage || sharing == null) return
    fun change(id: String, body: JSONObject) {
        actions.computerWrite(id, session.adminText("computerPage.errors.share")) {
            AdminComputerSharing.change(session, data.id, body)
        }
    }
    NessieSection {
        NessieSwitchRow(
            session.adminText("computerPage.people.everyone", "team" to session.viewer.teamName),
            sharing.optBoolean("everyone"),
            { change("team", AdminComputerSharing.team(it)) },
            detail = session.adminText("computerPage.people.everyoneHint"),
            isBusy = actions.busy == "team",
        )
    }
    AdminComputerNamedPeople(session, sharing, actions, ::change)
    AdminComputerAddPeople(session, data, sharing, actions, users)
    AdminComputerProjects(session, sharing, actions, ::change)
}

private fun AdminSession.computerRoles() = listOf(
    NessieOption("use", adminText("computerPage.people.canUse")),
    NessieOption("admin", adminText("computerPage.people.admin")),
)

@Composable
private fun AdminComputerNamedPeople(
    session: AdminSession,
    sharing: JSONObject,
    actions: PageActions,
    change: (String, JSONObject) -> Unit,
) {
    val owner = sharing.text("ownerUserId")
    sharing.rows("people").forEach { person ->
        val id = person.text("userId")
        val name = person.text("name")
        key(id) {
            if (id == owner) {
                NessieSection { NessieValueRow(name, session.adminText("computerPage.people.owner")) }
            } else {
                NessiePageMargin {
                    NessieFormField(name) {
                        NessieSelect(
                            session.adminText("computerPage.people.accessFor", "name" to name),
                            person.text("role"),
                            { change(id, AdminComputerSharing.person(id, it)) },
                            session.computerRoles(),
                        )
                    }
                }
                AdminComputerButton(
                    session.adminText("computerPage.people.remove"), NessieButtonVariant.Plain,
                    destructive = true, busy = actions.busy == id,
                ) { change(id, AdminComputerSharing.person(id, null)) }
            }
        }
    }
}

@Composable
private fun AdminComputerAddPeople(
    session: AdminSession,
    data: AdminComputerData,
    sharing: JSONObject,
    actions: PageActions,
    users: List<JSONObject>,
) {
    var search by remember { mutableStateOf("") }
    var chosen by remember { mutableStateOf(emptySet<String>()) }
    var role by remember { mutableStateOf("use") }
    val available = sharing.rows("availablePeople").map { it.text("userId") }.toSet()
    val named = sharing.rows("people").map { it.text("userId") }.toSet()
    val query = search.trim().lowercase()
    val candidates = users.filter { it.id in available && it.id !in named }
    if (candidates.isEmpty()) return
    val shown = if (query.isEmpty()) candidates
    else candidates.filter { adminComputerPersonLabel(it).lowercase().contains(query) }
    NessiePageMargin {
        NessieFormField(session.adminText("computerPage.people.add")) {
            NessieTextField(search, { search = it }, session.adminText("computerPage.people.search"))
        }
    }
    NessieSection {
        shown.forEach { user ->
            key(user.id) {
                NessieSwitchRow(adminComputerPersonLabel(user), user.id in chosen, {
                    chosen = if (it) chosen + user.id else chosen - user.id
                })
            }
        }
    }
    if (chosen.isEmpty()) return
    val count = chosen.size
    NessiePageMargin {
        val label = session.adminText("computerPage.people.access")
        NessieFormField(label) { NessieSelect(label, role, { role = it }, session.computerRoles()) }
    }
    AdminComputerButton(
        session.adminText("computerPage.people.addCount_${session.computerForm(count)}", "count" to count),
        busy = actions.busy == "add",
    ) {
        val people = chosen.sorted()
        val access = role
        actions.computerWrite("add", session.adminText("computerPage.errors.share")) {
            for (userId in people) {
                AdminComputerSharing.change(session, data.id, AdminComputerSharing.person(userId, access))
                chosen = chosen - userId
            }
            search = ""
        }
    }
}

@Composable
private fun AdminComputerProjects(
    session: AdminSession,
    sharing: JSONObject,
    actions: PageActions,
    change: (String, JSONObject) -> Unit,
) {
    var project by remember { mutableStateOf("") }
    val shared = sharing.rows("projects")
    NessieSection {
        NessieListRow(
            session.adminText("computerPage.projects.title"),
            subtitle = session.adminText("computerPage.projects.description"), subtitleLines = 8,
        )
        if (shared.isEmpty()) NessieListRow(session.adminText("computerPage.projects.none"))
        shared.forEach { item ->
            val id = item.text("projectId")
            key(id) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    NessieListRow(item.text("name"), Modifier.weight(1f))
                    NessieButton(
                        session.adminText("computerPage.people.remove"),
                        { change(id, AdminComputerSharing.project(id, false)) },
                        variant = NessieButtonVariant.Plain, size = NessieButtonSize.Compact,
                        destructive = true, isLoading = actions.busy == id,
                    )
                }
            }
        }
    }
    val taken = shared.map { it.text("projectId") }.toSet()
    val open = sharing.rows("availableProjects").filter { it.text("projectId") !in taken }
    if (open.isEmpty()) return
    NessiePageMargin {
        NessieFormField(session.adminText("computerPage.projects.choose")) {
            NessieSelect(
                session.adminText("computerPage.projects.placeholder"), project, { project = it },
                open.map { NessieOption(it.text("projectId"), it.text("name")) },
            )
        }
    }
    if (open.any { it.text("projectId") == project }) {
        AdminComputerButton(
            session.adminText("computerPage.projects.add"), NessieButtonVariant.Secondary,
            busy = actions.busy == project,
        ) { change(project, AdminComputerSharing.project(project, true)) }
    }
}
