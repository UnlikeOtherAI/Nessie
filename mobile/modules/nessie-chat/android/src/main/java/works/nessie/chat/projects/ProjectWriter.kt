package works.nessie.chat

import android.util.Log
import androidx.compose.runtime.*
import works.nessie.ui.*

/** The one way project settings and the backlog send a change: it says how it went and has the page read again. */
internal class ProjectWriter(val session: PageSession, val projectId: String, val actions: PageActions) {
    var toast by mutableStateOf<NessieToast?>(null)

    val path = "/api/v1/tasks/projects/${segment(projectId)}"
    val busy get() = actions.busy != null
    val version get() = actions.version

    /** [refusal] words a machine code the server answered with; [failure] is said otherwise. */
    fun change(
        id: String, failure: String, refusal: (Exception) -> String? = { null }, work: suspend () -> Unit,
    ) {
        actions.submitRecovering(id, { error ->
            Log.i("NessieProjects", "A project change was not made", error)
            val said = refusal(error) ?: failure
            toast = NessieToast(said)
            said
        }) {
            work()
            toast = NessieToast(session.proj("boardSettings.saved"))
            actions.refresh()
        }
    }
}

/** A refused save on General or People, in the web's words. */
internal fun PageSession.projChangeRefusal(error: Exception): String? = when ((error as? PageFailure)?.code) {
    "TEAM_NAME_MANAGED_BY_SSO" -> proj("projectSettings.changeRefusal.teamNameManaged")
    "TEAM_PROJECT_MEMBERSHIP_MANAGED_BY_SSO" -> proj("projectSettings.changeRefusal.membershipManaged")
    "PROJECT_NOT_FOUND" -> proj("projectSettings.unavailable")
    else -> null
}
