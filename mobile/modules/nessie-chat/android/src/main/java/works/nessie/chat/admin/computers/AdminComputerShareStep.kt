package works.nessie.chat

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import org.json.JSONObject
import works.nessie.ui.*

internal fun adminComputerPersonLabel(user: JSONObject): String =
    devDetails(user.text("displayName"), user.text("email"))

private data class PairingChoices(val people: List<JSONObject>, val onlyOwner: Boolean, val everyone: Boolean)

private suspend fun AdminSession.pairingAccess(executorId: String): JSONObject {
    val sharing = AdminComputerSharing.read(this, executorId)
    check(sharing.text("executorId") == executorId && sharing.text("teamId") == viewer.teamId)
    return sharing
}

private fun AdminSession.availableForPairing(sharing: JSONObject): Set<String> =
    sharing.rows("availablePeople").map { it.text("userId") }.toSet() -
        sharing.rows("people").map { it.text("userId") }.toSet() - viewer.userId - sharing.text("ownerUserId")

private suspend fun AdminSession.pairingChoices(executorId: String): PairingChoices {
    val sharing = pairingAccess(executorId)
    val allowed = availableForPairing(sharing)
    val people = computerRows("/api/v1/identity/users").filter { it.id in allowed }
    val team = sharing.optBoolean("everyone")
    val owner = sharing.text("ownerUserId")
    val onlyOwner = !team && owner == viewer.userId && sharing.rows("projects").isEmpty() &&
        sharing.rows("people").all { it.text("userId") == owner }
    return PairingChoices(people, onlyOwner, team)
}

private suspend fun AdminSession.addAccess(executorId: String, addTeam: Boolean, pending: Set<String>) {
    val sharing = pairingAccess(executorId)
    val remaining = pending - sharing.rows("people").map { it.text("userId") }.toSet()
    check(availableForPairing(sharing).containsAll(remaining))
    if (addTeam && !sharing.optBoolean("everyone")) {
        AdminComputerSharing.change(this, executorId, AdminComputerSharing.team(true))
    }
    remaining.sorted().forEach {
        AdminComputerSharing.change(this, executorId, AdminComputerSharing.person(it, "use"))
    }
}

/** Keep the unsaved selection outside the loader while reconciling a partial save. */
@Composable
internal fun AdminComputerShareStep(
    session: AdminSession,
    executorId: String,
    machine: String,
    done: (String) -> Unit,
) {
    val actions = rememberActions()
    var everyone by remember(executorId) { mutableStateOf(false) }
    var chosen by remember(executorId) { mutableStateOf(emptySet<String>()) }
    var search by remember(executorId) { mutableStateOf("") }
    NessiePageHeader(
        session.adminText("computersHome.add.share.title", "machine" to machine),
        subtitle = session.adminText("computersHome.add.share.text"),
    )
    key(executorId, actions.version) {
        AdminComputerLoad(
            session, executorId, failure = session.adminText("computersHome.sharing.loadFailed"),
            retainOnFailure = false, load = { session.pairingChoices(executorId) },
        ) { choices ->
            val pending = chosen.intersect(choices.people.map { it.id }.toSet())
            val addTeam = everyone && !choices.everyone
            val nothing = !addTeam && pending.isEmpty()
            val query = search.trim().lowercase()
            val shown = choices.people.filter { query.isEmpty() || adminComputerPersonLabel(it).lowercase().contains(query) }
            val saving = if (actions.busy != null) session.adminText("computersHome.add.share.saving") else null
            NessieSection {
                NessieSwitchRow(
                    session.adminText("computersHome.add.share.everyone", "team" to session.viewer.teamName),
                    choices.everyone || everyone, { everyone = it },
                    lockedReason = if (choices.everyone) session.adminText("computerPage.people.everyoneHint") else saving,
                )
            }
            NessiePageMargin {
                NessieFormField(session.adminText("computersHome.add.share.people")) {
                    NessieTextField(search, { search = it }, session.adminText("computersHome.add.share.search"),
                        enabled = saving == null)
                }
            }
            if (shown.isNotEmpty()) NessieSection {
                shown.forEach { person ->
                    key(person.id) {
                        NessieSwitchRow(
                            adminComputerPersonLabel(person), person.id in chosen,
                            { chosen = if (it) chosen + person.id else chosen - person.id },
                            lockedReason = saving,
                        )
                    }
                }
            }
            actions.error?.let { NessiePageMargin { NessieNotice(it, tone = NessieTone.Danger) } }
            NessiePageMargin { NessieNotice(session.adminText("computersHome.add.share.next")) }
            if (nothing && choices.onlyOwner && saving == null) {
                AdminComputerButton(session.adminText("computersHome.add.share.onlyMe"), NessieButtonVariant.Secondary) {
                    done("")
                }
            }
            AdminComputerButton(
                saving ?: session.adminText("computersHome.add.share.save"), busy = saving != null,
            ) {
                if (nothing) done("?tab=agents")
                else actions.computerWrite("share", session.adminText("computersHome.add.share.failed")) {
                    session.addAccess(executorId, addTeam, pending)
                    done("?tab=agents")
                }
            }
        }
    }
}
