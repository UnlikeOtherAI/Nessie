package works.nessie.chat

import androidx.compose.runtime.*
import java.util.UUID
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import org.json.JSONObject
import works.nessie.ui.*

/** How far the archive of a team is, as UnlikeOtherAI signed it. */
private suspend fun receipt(session: AdminSession, ticket: String): String =
    session.post("/api/team-archive/receipt", JSONObject().put("ticket", ticket)).text("status")

/** Archives the team in use, asked twice. UnlikeOtherAI stops its billing and access; a receipt says how far it is. */
@Composable
internal fun AdvancedArchiveTeam(session: AdminSession, version: Int) {
    val viewer = session.viewer
    val team = AdvancedTeam.currentName(viewer)
    val path = "/api/v1/identity/teams/" + segment(viewer.teamId) + "/archive"
    var step by remember { mutableIntStateOf(0) }
    var ticket by remember { mutableStateOf<String?>(null) }
    var archived by remember { mutableStateOf(false) }
    val pending = ticket
    LaunchedEffect(pending) {
        // Billing across the connected products stops within a few minutes.
        if (pending != null) repeat(200) {
            if (archived) return@LaunchedEffect
            delay(3_000)
            try {
                archived = receipt(session, pending) == "ARCHIVED"
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: Exception) {
                // An unanswered read is asked again.
            }
        }
    }
    if (pending != null) {
        ArchiveOutcome(session, team, archived)
        return
    }
    if (!viewer.isUoa || viewer.teamId.isEmpty()) {
        AdvancedNotice(session.adminText("settings.danger.unavailable"), tone = NessieTone.Danger)
        return
    }
    AdvancedRead(
        session, "archive", session.adminText("settings.danger.unavailable"), version = version,
        load = { session.get("$path/access").optBoolean("canArchive") },
    ) { allowed ->
        if (allowed) {
            AdvancedText(team, role = NessieTextRole.Heading, color = NessieColorRole.Ink)
            AdvancedText(session.adminText("settings.danger.description", "team" to team))
            AdvancedNotice(session.adminText("settings.danger.sharedScope"), tone = NessieTone.Warning)
            AdvancedNotice(session.adminText("settings.danger.retention"))
            AdvancedButton(session.adminText("settings.danger.deleteTeam"), destructive = true) { step = 1 }
        } else AdvancedNotice(session.adminText("settings.danger.unavailable"), tone = NessieTone.Danger)
    }
    ArchiveConfirmation(session, team, path, step, { step = it }) { prepared, done ->
        archived = done
        step = 0
        ticket = prepared
    }
}

@Composable
private fun ArchiveOutcome(session: AdminSession, team: String, archived: Boolean) {
    if (archived) AdvancedNotice(
        session.adminText("settings.danger.billingStopped") + " " +
            session.adminText("settings.danger.deletionHeld"),
        title = session.adminText("settings.danger.doneTitle", "team" to team), tone = NessieTone.Success,
    ) else {
        AdvancedNotice(
            session.adminText("settings.danger.pendingBody"),
            title = session.adminText("settings.danger.pendingTitle", "team" to team),
        )
        NessieSpinner()
    }
    AdvancedText(session.adminText("settings.danger.accessStopped"))
    AdvancedButton(
        session.adminText("settings.danger.continue"), variant = NessieButtonVariant.Primary,
    ) { session.signOut() }
}

@Composable
private fun ArchiveConfirmation(
    session: AdminSession, team: String, path: String, step: Int, onStep: (Int) -> Unit,
    onArchived: (String, Boolean) -> Unit,
) {
    val actions = rememberAdvancedActions(session)
    // One request however often it is retried, so a lost answer never archives twice.
    val request = remember { UUID.randomUUID().toString() }
    var armed by remember { mutableStateOf(false) }
    // Long enough to outlast a double tap; short enough not to be noticed.
    LaunchedEffect(step) {
        armed = false
        delay(500)
        armed = true
    }
    fun archive() = actions.run(
        "archive", session.adminText("settings.danger.failed", "team" to team), exactly = true,
    ) {
        val prepared = session.post("$path/prepare", JSONObject().put("requestId", request)).text("ticket")
        check(prepared.isNotEmpty())
        var status = attempt { receipt(session, prepared) }
        if (status.isNullOrEmpty()) {
            // A lost answer is settled by the receipt, never by asking for the archive again.
            attempt { session.post(path, JSONObject().put("ticket", prepared)) }
            status = receipt(session, prepared)
        }
        onArchived(prepared, status == "ARCHIVED")
    }
    NessieSheet(
        if (step == 2) session.adminText("settings.danger.finalTitle")
        else session.adminText("settings.danger.firstTitle"),
        step > 0, { if (actions.busy == null) onStep(0) },
    ) {
        AdvancedNotice(
            if (step == 2) session.adminText("settings.danger.finalBody", "team" to team)
            else session.adminText("settings.danger.firstBody", "team" to team),
            tone = NessieTone.Warning,
        )
        if (step == 2) AdvancedNotice(session.adminText("settings.danger.sharedScope"), tone = NessieTone.Warning)
        AdvancedOutcome(actions)
        AdvancedButton(session.adminText("settings.danger.keepTeam"), enabled = actions.busy == null) { onStep(0) }
        if (step == 2) AdvancedButton(
            when {
                actions.busy != null -> session.adminText("settings.danger.stopping")
                actions.error == null -> session.adminText("settings.danger.finalConfirm")
                else -> session.adminText("settings.danger.retry")
            },
            destructive = true, loading = actions.busy != null, enabled = armed,
        ) { archive() }
        else AdvancedButton(session.adminText("settings.danger.firstConfirm"), destructive = true) { onStep(2) }
    }
}

private suspend fun <T> attempt(work: suspend () -> T): T? = try {
    work()
} catch (cancelled: CancellationException) {
    throw cancelled
} catch (_: Exception) {
    null
}
