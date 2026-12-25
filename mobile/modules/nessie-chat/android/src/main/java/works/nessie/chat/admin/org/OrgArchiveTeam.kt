package works.nessie.chat

import androidx.compose.runtime.*
import java.util.UUID
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import org.json.JSONObject
import works.nessie.ui.*

/**
 * Archives the team this session is in, for somebody UnlikeOtherAI lets do it. Any screen may mount it;
 * one that is only about this [explains] why the control is missing.
 */
@Composable
internal fun OrgArchiveTeam(session: AdminSession, explains: Boolean = false) {
    val team = session.viewer.raw.rows("uoaTeams").firstOrNull { it.optBoolean("active") }?.text("label")
        ?: session.viewer.teamName
    var allowed by remember { mutableStateOf<Boolean?>(null) }
    var asking by remember { mutableStateOf(false) }
    var receipt by remember { mutableStateOf<JSONObject?>(null) }
    LaunchedEffect(session.viewer.teamId) {
        allowed = try {
            session.viewer.isUoa && session.get(archivePath(session) + "/access").optBoolean("canArchive")
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: Exception) {
            false
        }
    }
    val answer = receipt
    when {
        answer != null -> ArchiveOutcome(session, team, answer)
        allowed == true -> NessieSection(title = session.adminText("settings.danger.title"),
            footer = session.adminText("settings.danger.retention")) {
            NessieListRow(session.adminText("settings.danger.deleteTeam"),
                subtitle = session.adminText("settings.danger.description", "team" to team),
                leading = NessieRowLeading.Icon(NessieIconName.Archive, NessieTone.Danger), destructive = true,
                subtitleLines = 5, onClick = { asking = true })
        }
        allowed == false && explains -> OrgNote(session.adminText("settings.danger.unavailable"), NessieTone.Danger)
    }
    if (asking) ArchiveSheet(session, team, close = { asking = false }) {
        asking = false
        receipt = it
        // Nobody can use the team now, so the app's next read ends the session.
        session.refreshSession()
    }
}

private fun archivePath(session: AdminSession) = "/api/v1/identity/teams/${segment(session.viewer.teamId)}/archive"

@Composable
private fun ArchiveOutcome(session: AdminSession, team: String, receipt: JSONObject) = NessiePageMargin {
    if (receipt.text("status") == "ARCHIVED") NessieNotice(
        session.adminText("settings.danger.billingStopped") + " " + session.adminText("settings.danger.deletionHeld"),
        title = session.adminText("settings.danger.doneTitle", "team" to team), tone = NessieTone.Success)
    else NessieNotice(session.adminText("settings.danger.pendingBody"),
        title = session.adminText("settings.danger.pendingTitle", "team" to team), tone = NessieTone.Warning)
}

/** Asks twice. The second answer arms only after half a second, so a double tap cannot give both. */
@Composable
private fun ArchiveSheet(session: AdminSession, team: String, close: () -> Unit, done: (JSONObject) -> Unit) {
    val action = rememberOrgAction()
    var last by remember { mutableStateOf(false) }
    var armed by remember { mutableStateOf(false) }
    // One per question, so a retry after a lost answer asks about the same archive.
    val requestId = remember { UUID.randomUUID().toString() }
    LaunchedEffect(last) {
        if (last) {
            delay(500)
            armed = true
        }
    }
    fun archive() = action.run("archive", { session.adminText("settings.danger.failed", "team" to team) }) {
        val ticket = session.post(archivePath(session) + "/prepare", orgBody("requestId" to requestId)).text("ticket")
        val earlier = archiveReceipt(session, ticket)
        if (earlier != null) done(earlier)
        else {
            try {
                session.post(archivePath(session), orgBody("ticket" to ticket))
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: Exception) {
                // An answer that got lost is settled by the receipt below.
            }
            done(checkNotNull(archiveReceipt(session, ticket)))
        }
    }
    NessieSheet(if (last) session.adminText("settings.danger.finalTitle")
        else session.adminText("settings.danger.firstTitle"), isPresented = true,
        onClose = { if (!action.busy) close() }) {
        OrgNote(if (last) session.adminText("settings.danger.finalBody", "team" to team)
            else session.adminText("settings.danger.firstBody", "team" to team), NessieTone.Warning)
        if (last) OrgNote(session.adminText("settings.danger.sharedScope"), NessieTone.Warning)
        OrgProblem(session, action)
        OrgButton(when {
            action.busy -> session.adminText("settings.danger.stopping")
            action.error != null -> session.adminText("settings.danger.retry")
            last -> session.adminText("settings.danger.finalConfirm")
            else -> session.adminText("settings.danger.firstConfirm")
        }, destructive = true, loading = action.busy, enabled = !last || armed) { if (last) archive() else last = true }
        OrgButton(session.adminText("settings.danger.keepTeam"), enabled = !action.busy, onClick = close)
    }
}

/** What became of the archive, or null when none was asked for. */
private suspend fun archiveReceipt(session: AdminSession, ticket: String): JSONObject? = try {
    session.post("/api/team-archive/receipt", orgBody("ticket" to ticket))
} catch (failure: PageFailure) {
    if (failure.orgStatus == 404) null else throw failure
}
