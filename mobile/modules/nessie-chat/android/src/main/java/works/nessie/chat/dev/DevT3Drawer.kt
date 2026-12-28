package works.nessie.chat

import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

/** What a session's Terminal, Branches and Workspace buttons open. */
@Composable
internal fun DevT3Drawer(
    session: PageSession, machine: String, thread: String, kind: String, data: JSONObject, actions: PageActions,
    currentRead: Boolean, close: () -> Unit,
) {
    val item = data.obj("session")
    val workspace = data.obj("thread").text("worktreePath")
    val environment = data.text("environmentId")
    val diff = kind == "branches"
    if (kind == "terminal") {
        NessieText(session.dev(
            "t3Session.drawers.computerSession", "machine" to data.text("machineLabel"), "id" to thread))
        NessieButton(session.dev("t3Session.drawers.openComputer"), {
            close()
            session.open("/dev/computers/${segment(machine)}?view=sessions")
        })
    } else {
        if (diff) {
            NessieText(item.text("branch").ifEmpty { session.dev("t3Session.drawers.defaultBranch") })
            val count = item.optInt("pullRequestCount")
            if (count > 0) NessieText(session.devCount("t3Session.drawers.prCount", count))
        } else NessieText(workspace.ifEmpty { item.text("projectTitle") }, selectable = true)
        if (data.optBoolean("bridgeReady") && currentRead && (diff || workspace.isNotBlank())) {
            DevInspect(session, "/api/v1/executors/${segment(machine)}/t3-sessions/${segment(thread)}", diff, actions)
            actions.error?.let { NessieNotice(it, tone = NessieTone.Danger) }
        }
    }
    if (environment.isNotBlank()) {
        val id = segment(thread).replace(".", "%2E")
        CardLink(session, session.dev("ticket.openInT3"), "https://app.t3.codes/threads/${segment(environment)}/$id")
    }
}

@Composable
private fun DevInspect(session: PageSession, path: String, diff: Boolean, actions: PageActions) {
    var content by remember(path, diff) { mutableStateOf("") }
    NessieButton(session.dev(if (diff) "t3Session.drawers.loadDiff" else "t3Session.drawers.listFiles"),
        enabled = actions.busy == null, onClick = {
            actions.submit("inspect", session.dev("t3Session.drawers.loadFailed")) {
                val result = session.post("$path/inspect", cardJson("kind" to if (diff) "diff" else "workspace"))
                content = if (diff) {
                    (if (result.opt("result") is String) result.text("result") else result.obj("result").text("diff"))
                        .ifBlank { session.dev("t3Session.drawers.emptyDiff") }
                } else result.obj("result").rows("entries").take(120)
                    .joinToString("\n") { it.text("path").ifEmpty { it.text("name") } }
                    .ifBlank { session.dev("t3Session.drawers.noFiles") }
            }
        })
    if (content.isNotBlank()) SelectionContainer { NessieText(content, role = NessieTextRole.Mono) }
}

/**
 * The catalogue key for why a computer's T3 Code could not be read, from the code the server sends with
 * its English sentence. A code with no words of its own, or no code, says the general one.
 */
internal fun devBridgeReason(code: String) = "native.bridge." + when (code) {
    "bridge_unavailable" -> "unavailable"
    "t3_offline" -> "offline"
    "disabled" -> "disabled"
    "bridge_timeout" -> "timeout"
    "bridge_busy" -> "busy"
    "bridge_disconnected" -> "changed"
    "not_found" -> "missing"
    else -> "failed"
}
