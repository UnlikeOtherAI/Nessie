package works.nessie.chat

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import org.json.JSONObject
import works.nessie.ui.*

internal fun adminComputerPersonLabel(user: JSONObject): String =
    devDetails(user.text("displayName"), user.text("email"))

/** The last step of adding a computer: the whole team, named people, or only the owner for now. */
@Composable
internal fun AdminComputerShareStep(
    session: AdminSession,
    executorId: String,
    machine: String,
    done: (String) -> Unit,
) {
    val actions = rememberActions()
    var everyone by remember { mutableStateOf(false) }
    var chosen by remember { mutableStateOf(emptySet<String>()) }
    var search by remember { mutableStateOf("") }
    var people by remember { mutableStateOf(emptyList<JSONObject>()) }
    LaunchedEffect(executorId) {
        val sharing = adminComputerOptional { AdminComputerSharing.read(session, executorId) }
            ?: return@LaunchedEffect
        val users = adminComputerOptional { session.computerRows("/api/v1/identity/users") }
            ?: return@LaunchedEffect
        val allowed = sharing.rows("availablePeople").map { it.text("userId") }.toSet()
        people = users.filter { it.id in allowed && it.id != session.viewer.userId }
    }
    val nothing = !everyone && chosen.isEmpty()
    val query = search.trim().lowercase()
    val shown = people.filter { query.isEmpty() || adminComputerPersonLabel(it).lowercase().contains(query) }
    NessiePageHeader(
        session.adminText("computersHome.add.share.title", "machine" to machine),
        subtitle = session.adminText("computersHome.add.share.text"),
    )
    NessieSection {
        NessieSwitchRow(
            session.adminText("computersHome.add.share.everyone", "team" to session.viewer.teamName),
            everyone, { everyone = it },
        )
    }
    NessiePageMargin {
        NessieFormField(session.adminText("computersHome.add.share.people")) {
            NessieTextField(search, { search = it }, session.adminText("computersHome.add.share.search"))
        }
    }
    if (shown.isNotEmpty()) NessieSection {
        shown.forEach { person ->
            key(person.id) {
                NessieSwitchRow(
                    adminComputerPersonLabel(person), person.id in chosen,
                    { chosen = if (it) chosen + person.id else chosen - person.id },
                )
            }
        }
    }
    actions.error?.let { NessiePageMargin { NessieNotice(it, tone = NessieTone.Danger) } }
    NessiePageMargin { NessieNotice(session.adminText("computersHome.add.share.next")) }
    if (nothing) {
        AdminComputerButton(session.adminText("computersHome.add.share.onlyMe"), NessieButtonVariant.Secondary) {
            done("")
        }
    }
    AdminComputerButton(
        if (actions.busy != null) session.adminText("computersHome.add.share.saving")
        else session.adminText("computersHome.add.share.save"),
        busy = actions.busy != null,
    ) {
        if (nothing) done("?tab=agents")
        else actions.submit("share", session.adminText("computersHome.add.share.failed")) {
            if (everyone) AdminComputerSharing.change(session, executorId, AdminComputerSharing.team(true))
            chosen.sorted().forEach {
                AdminComputerSharing.change(session, executorId, AdminComputerSharing.person(it, "use"))
            }
            done("?tab=agents")
        }
    }
}
