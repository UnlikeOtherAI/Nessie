package works.nessie.chat

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import org.json.JSONObject
import works.nessie.ui.*

private enum class AdminComputerSyncConfirm { TurnOff, DeleteHeld }

private val adminComputerSyncStale =
    setOf("EXECUTOR_FOLDER_SYNC_STATE_INVALID", "EXECUTOR_FOLDER_SYNC_HELD_DELETES_CHANGED")

/** What the sync read says, as the tab words it. */
private class AdminComputerSyncFacts(val sync: JSONObject) {
    val status = sync.text("status")
    val owner = sync.optBoolean("canManage")
    val report = sync.optJSONObject("report")
    val counts = report?.optJSONObject("counts") ?: JSONObject()
    val rows = sync.obj("conflicts").rows("items")
    val applying = rows.any { it.text("state") == "resolving" }
    val pending = counts.optInt("pendingUploads") + counts.optInt("pendingDownloads") + counts.optInt("waiting")
    val deciding = status !in listOf("not_requested", "requested", "disabled")

    val state: String get() {
        if (status != "live") return if (status == "not_private") "disabled" else status
        val word = report?.text("state") ?: return "starting"
        val stopped = listOf("root_missing", "disk_full", "offline", "paused", "needs_reauthorization")
        if (word in stopped) return word
        if (listOf("openConflicts", "heldDeletes", "errors").any { counts.optInt(it) > 0 }) {
            return "needs_attention"
        }
        if (applying || pending > 0) return "syncing"
        if (word == "up_to_date") return "up_to_date"
        return if (word == "syncing" || word == "needs_attention") "syncing" else "starting"
    }
}

private fun syncTone(state: String): NessieTone = when (state) {
    "up_to_date" -> NessieTone.Success
    "needs_attention", "requested" -> NessieTone.Warning
    "disk_full", "error", "needs_reauthorization", "root_missing" -> NessieTone.Danger
    "starting", "syncing" -> NessieTone.Info
    else -> NessieTone.Neutral
}

/** The Sync tab: whether this computer keeps a copy of the owner's documents, and what that copy is doing. */
@Composable
internal fun AdminComputerSync(session: AdminSession, data: AdminComputerData, actions: PageActions) {
    val facts = AdminComputerSyncFacts(data.sync ?: JSONObject())
    var confirming by remember { mutableStateOf<AdminComputerSyncConfirm?>(null) }
    val folder = facts.sync.text("rootLabel")
        .ifEmpty { session.adminText("computerPage.sync.folderUnknown") }
    // One write to this computer's sync. A screen that fell behind reads again and says so.
    fun send(tail: String, body: JSONObject = JSONObject()) {
        val failure = session.adminText("computerPage.sync.errors.change")
        val stale = session.adminText("computerPage.sync.errors.stale")
        actions.submitRecovering("sync", { error ->
            val code = (error as? PageFailure)?.detail?.obj("error")?.text("code")
            if (code in adminComputerSyncStale) stale else failure
        }) {
            try {
                session.post(adminComputerPath(data.id, "/folder-sync$tail"), body)
            } finally {
                actions.refresh()
            }
        }
    }
    AdminComputerSyncSummary(session, data.name, folder, facts)
    AdminComputerSyncControls(session, data.name, facts, actions.busy != null, { send(it) }) { confirming = it }
    val held = facts.sync.optJSONObject("heldDeletes")
    if (facts.owner && facts.deciding && held != null) {
        AdminComputerHeldDeletes(session, data.name, held, { tail, body -> send(tail, body) }) { confirming = it }
    }
    if (facts.owner && facts.deciding) {
        AdminComputerSyncDecisions(session, data.name, facts.sync.obj("conflicts")) { tail, body ->
            send(tail, body)
        }
    }
    val count = held?.optInt("count") ?: 0
    val deleting = confirming == AdminComputerSyncConfirm.DeleteHeld
    NessieConfirm(
        isPresented = confirming != null,
        title = if (deleting) session.adminText(
            "computerPage.sync.held.confirmTitle_${session.computerForm(count)}", "count" to count,
        ) else session.adminText("computerPage.sync.controls.turnOffTitle", "name" to data.name),
        confirmTitle = if (deleting) session.adminText("computerPage.sync.held.delete")
        else session.adminText("computerPage.sync.controls.turnOff"),
        cancelTitle = session.adminText("computerPage.sync.cancel"),
        onConfirm = {
            confirming = null
            if (deleting) send("/held-deletes/confirm", JSONObject().put("batchId", held?.text("batchId")))
            else send("/disable")
        },
        onDismiss = { confirming = null },
        message = if (deleting) session.adminText("computerPage.sync.held.confirmBody", "name" to data.name)
        else session.adminText("computerPage.sync.controls.turnOffBody", "name" to data.name),
    )
}

private fun AdminSession.syncLine(name: String, folder: String, facts: AdminComputerSyncFacts): String {
    val state = facts.state
    if (state != "syncing") {
        return adminText("computerPage.sync.state.${state}.line", "folder" to folder, "name" to name)
    }
    if (facts.applying) return adminText("computerPage.sync.conflicts.applying", "name" to name)
    val pending = facts.pending
    if (pending > 0) {
        return adminText("computerPage.sync.syncingLine_${computerForm(pending)}", "count" to pending)
    }
    return adminText("computerPage.sync.checkingLine")
}

@Composable
private fun AdminComputerSyncSummary(
    session: AdminSession,
    name: String,
    folder: String,
    facts: AdminComputerSyncFacts,
) {
    val state = facts.state
    NessieSection {
        NessieListRow(
            session.adminText("computerPage.sync.title"),
            subtitle = session.adminText("computerPage.sync.description", "name" to name), subtitleLines = 12,
        )
        NessieListRow(
            session.adminText("computerPage.sync.state.${state}.label"),
            subtitle = session.syncLine(name, folder, facts),
            leading = NessieRowLeading.Dot(syncTone(state)), subtitleLines = 8,
        )
    }
    val health = facts.sync.obj("health").text("reason")
    if (health.isNotEmpty() && health != "held_deletes") {
        NessiePageMargin {
            NessieNotice(
                session.adminText("computerPage.sync.health.${health}", "name" to name), tone = NessieTone.Danger,
            )
        }
    }
    if (state == "requested" && facts.owner) {
        NessiePageMargin {
            NessieNotice(
                session.adminText("computerPage.sync.allow.disclosure", "folder" to folder, "name" to name),
                tone = NessieTone.Warning,
            )
        }
    }
    if (state != "not_requested" && state != "requested") AdminComputerSyncRows(session, folder, facts)
    val skipped = facts.counts.optInt("notSynced")
    if (skipped > 0) {
        AdminComputerNote(
            session.adminText("computerPage.sync.notSynced_${session.computerForm(skipped)}", "count" to skipped),
        )
    }
}

@Composable
private fun AdminComputerSyncRows(session: AdminSession, folder: String, facts: AdminComputerSyncFacts) {
    val reported = facts.sync.text("lastReportAt")
    NessieSection {
        NessieValueRow(session.adminText("computerPage.sync.facts.folder"), folder, isMonospaced = true)
        if (facts.counts.has("entries") && !facts.counts.isNull("entries")) {
            NessieValueRow(
                session.adminText("computerPage.sync.facts.files"), facts.counts.optInt("entries").toString(),
            )
        }
        NessieValueRow(
            session.adminText("computerPage.sync.facts.lastReport"),
            if (reported.isEmpty()) session.adminText("computerPage.sync.facts.never")
            else session.computerAgo(reported),
        )
    }
}

@Composable
private fun AdminComputerSyncControls(
    session: AdminSession,
    name: String,
    facts: AdminComputerSyncFacts,
    busy: Boolean,
    send: (String) -> Unit,
    confirm: (AdminComputerSyncConfirm) -> Unit,
) {
    val status = facts.status
    if (facts.state == "requested" && facts.owner) {
        AdminComputerButton(session.adminText("computerPage.sync.allow.button"), busy = busy) { send("/confirm") }
    }
    if (facts.owner && status == "needs_reauthorization") {
        AdminComputerButton(session.adminText("computerPage.sync.controls.reauthorize"), busy = busy) {
            send("/reauthorize")
        }
    }
    if (facts.owner && status == "live") {
        AdminComputerButton(
            session.adminText("computerPage.sync.controls.pause"), NessieButtonVariant.Secondary, busy = busy,
        ) { send("/pause") }
    }
    if (facts.owner && status == "paused") {
        AdminComputerButton(
            session.adminText("computerPage.sync.controls.resume"), NessieButtonVariant.Secondary, busy = busy,
        ) { send("/resume") }
    }
    if (facts.sync.optBoolean("canDisable") && status !in listOf("disabled", "not_requested")) {
        AdminComputerButton(
            if (status == "requested") session.adminText("computerPage.sync.controls.decline")
            else session.adminText("computerPage.sync.controls.turnOff"),
            NessieButtonVariant.Secondary,
        ) { confirm(AdminComputerSyncConfirm.TurnOff) }
    }
    if (!facts.owner) AdminComputerNote(session.adminText("computerPage.sync.ownerOnly", "name" to name))
}

@Composable
private fun AdminComputerHeldDeletes(
    session: AdminSession,
    name: String,
    held: JSONObject,
    send: (String, JSONObject) -> Unit,
    confirm: (AdminComputerSyncConfirm) -> Unit,
) {
    val count = held.optInt("count")
    val reason = held.text("reason")
    val values = arrayOf<Pair<String, Any?>>("count" to count, "name" to name)
    NessiePageMargin {
        NessieNotice(
            if (reason == "mass_delete") session.adminText(
                "computerPage.sync.held.reason.mass_delete_${session.computerForm(count)}", *values,
            ) else session.adminText("computerPage.sync.held.reason.${reason}", *values),
            title = session.adminText("computerPage.sync.held.title"), tone = NessieTone.Warning,
        )
    }
    val sample = held.strings("sample")
    if (sample.isNotEmpty()) NessiePageMargin { NessieCodeBlock(sample.joinToString("\n")) }
    AdminComputerButton(session.adminText("computerPage.sync.held.restore")) {
        send("/held-deletes/restore", JSONObject().put("batchId", held.text("batchId")))
    }
    AdminComputerButton(
        session.adminText("computerPage.sync.held.delete"), NessieButtonVariant.Secondary, destructive = true,
    ) { confirm(AdminComputerSyncConfirm.DeleteHeld) }
}
