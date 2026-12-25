package works.nessie.chat

import androidx.compose.ui.graphics.Color
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.NessieSheetPerson

/*
 * How changes leave the device and how other people's arrive.
 * The same rules live in ios/Docs/DocsSheetSending.swift.
 */

private const val LONGEST_PAUSE = 30_000L

/** What a person types reaches the others up to this length. */
private const val SHARED_DRAFT = 256

/**
 * Sends what is waiting, in order, until nothing is. It outlives the screen, so a change made just before leaving
 * still arrives.
 */
internal fun DocsSheetSession.send() {
    if (sending != null) return
    val kept = page.keep()
    val line = kept?.session ?: page
    sending = sender.launch {
        try {
            drain(line)
        } finally {
            sending = null
            kept?.release()
        }
        // A change taken back while offline leaves nothing to say that the connection returned.
        if (isOffline) changed()
    }.takeIf { it.isActive }
}

private suspend fun DocsSheetSession.drain(line: PageSession) {
    var pause = 1_000L
    while (line.active()) {
        val write = queue.waiting.firstOrNull() ?: return
        queue = queue.sending()
        try {
            val address = if (write.change is DocsSheetChange.Edit) "edits" else "undo"
            val answer = line.post(path.base + address, body(write))
            pause = 1_000L
            isOffline = false
            landed(write, answer)
        } catch (error: CancellationException) {
            throw error
        } catch (error: Exception) {
            if (error.refusedDefinitively) {
                isOffline = false
                refused(write, error)
            } else {
                // Nobody knows whether it arrived. The same id is sent again, and the server applies it once.
                isOffline = true
                delay(pause)
                pause = minOf(LONGEST_PAUSE, pause * 2)
            }
        }
    }
}

private fun DocsSheetSession.body(write: DocsSheetWrite): JSONObject {
    val body = JSONObject().put("clientOpId", write.id)
    if (write.sheet == sheet) view()?.let { body.put("view", it) }
    when (val change = write.change) {
        DocsSheetChange.Undo -> body.put("direction", "undo")
        DocsSheetChange.Redo -> body.put("direction", "redo")
        is DocsSheetChange.Edit -> body.put("baseSeq", write.base).put("ownOpIds", JSONArray(write.own))
            .put("operations", JSONArray(change.operations))
    }
    return body
}

/** The part of the screen the server is asked to answer with. */
private fun DocsSheetSession.view(): JSONObject? {
    val shown = visible.maxByOrNull { it.size }?.takeIf { it.size <= DocsSheetRules.CELL_LIMIT } ?: return null
    return JSONObject().put("sheet", sheet).put("range", DocsSheetRules.json(shown))
}

private suspend fun DocsSheetSession.landed(write: DocsSheetWrite, answer: JSONObject) {
    head = maxOf(head, answer.optInt("headSeq"))
    val seq = if (answer.isNull("seq")) null else answer.optInt("seq")
    val isAlone = queue.isNext(seq)
    queue = queue.land(write.id, seq)
    undoable = answer.optBoolean("canUndo") to answer.optBoolean("canRedo")
    answer.text("safetyNetVersionId").ifEmpty { null }?.let { savedVersion = it }
    val window = answer.optJSONObject("changed")?.let { DocsSheetWindow.of(it, fontSize) }
    if (window != null) merge(window, whole = false)
    val isShown = window != null || answer.optBoolean("noop")
    val wasLayoutCurrent = layoutAt == epoch
    epoch += 1
    if (write.moves || answer.optBoolean("layoutChanged") || !isShown) {
        // The change stays laid over the sheet, and a move keeps the sheet closed, until it has been read back.
        readBack()
    } else {
        if (wasLayoutCurrent) layoutAt = epoch
        if (!isAlone) refresh()
    }
    queue = queue.remove(write.id)
}

private suspend fun DocsSheetSession.readBack() {
    while (needsReading && failure == null && page.active()) {
        val round = refresh()
        round.join()
        // The screen was left while it was being read: there is nobody to show it to.
        if (round.isCancelled || !needsReading || failure != null) return
        delay(2_000)
    }
}

private fun DocsSheetSession.refused(write: DocsSheetWrite, error: Exception) {
    val reason = page.sheets(DocsSheetRules.refusal(error.refusalCode, error.refusalStatus))
    val only = (write.preview as? DocsSheetPreview.Typed)?.cells?.entries?.singleOrNull()
    refusal = if (only == null) reason else {
        page.sheets("refused.cell", "cell" to only.key.name, "text" to only.value, "reason" to reason)
    }
    queue = queue.remove(write.id)
    opening = null
    if (error.accessLost) queue = queue.clear()
    changed()
}

/** The live lane, for as long as the screen is in front. */
internal suspend fun DocsSheetSession.run(scope: CoroutineScope) {
    presence.place = { place() }
    // Whatever was said while nobody listened is in the state that is read now.
    presence.connected = { changed() }
    presence.heard = { name, data -> heard(name, data) }
    refresh()
    if (!queue.isEmpty) send()
    presence.run(scope, draft.isEditing)
}

private fun DocsSheetSession.heard(name: String, data: JSONObject) {
    when (name) {
        "sheet.ops" -> {
            val seq = data.optInt("seq")
            if (data.text("clientOpId") !in queue.made && (seq == 0 || seq > head)) later()
        }
        "sheet.snapshot", "sheet.closed" -> later()
    }
}

/** The changes of somebody typing quickly are read together. */
private fun DocsSheetSession.later() {
    if (soon?.isActive == true) return
    soon = reader.launch {
        delay(200)
        soon = null
        changed()
    }
}

private fun DocsSheetSession.place(): DocsPresencePlace {
    val cursor = JSONObject().put("r", selection.first.row).put("c", selection.first.column)
    val anchor = JSONObject().put("kind", "cells").put("sheet", sheet)
        .put("selection", DocsSheetRules.json(selection)).put("cursor", cursor)
    if (!draft.isEditing || !canWrite) return DocsPresencePlace("spreadsheet", anchor, null)
    val typed = JSONObject().put("r", draft.cell.row).put("c", draft.cell.column)
        .put("text", draft.text.take(SHARED_DRAFT))
    return DocsPresencePlace("spreadsheet", anchor, JSONObject().put("surface", "spreadsheet").put("draft", typed))
}

/** The others who are in this sheet, for the grid. [otherwise] colours somebody whose own colour is not known. */
internal fun DocsSheetSession.people(otherwise: Color): List<NessieSheetPerson> = presence.peers.mapNotNull { peer ->
    val place = peer.cells?.takeIf { it.sheet == sheet } ?: return@mapNotNull null
    NessieSheetPerson(peer.id, peer.name, DocsSheetInk.of(peer.color)?.color ?: otherwise, place.range, place.draft)
}
