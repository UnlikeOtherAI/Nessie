package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

/**
 * One line about the reader's own computers that keep these documents in a folder. A request waiting for them
 * comes first, then a sync that needs them, then where it syncs to.
 */
private class DocsSyncLine(val computerId: String, val title: String, val urgent: Boolean)

private fun docsSyncLine(session: PageSession, computers: List<JSONObject>): DocsSyncLine? {
    fun line(computer: JSONObject, key: String, urgent: Boolean) = DocsSyncLine(
        computer.text("executorId"), session.docs(key, "name" to computer.text("name")), urgent,
    )
    computers.firstOrNull { it.text("status") == "requested" }?.let { return line(it, "sync.requested", true) }
    computers.firstOrNull {
        it.text("status") in setOf("needs_reauthorization", "error") ||
            (it.optInt("openConflicts") > 0 && it.text("status") in setOf("live", "paused"))
    }?.let { return line(it, "sync.needsYou", true) }
    val live = computers.filter { it.text("status") == "live" }
    val first = live.firstOrNull()
    if (first != null) {
        if (live.size == 1) return line(first, "sync.toOne", false)
        return DocsSyncLine(first.text("executorId"), session.docsCount("sync.computers", live.size), false)
    }
    return computers.firstOrNull { it.text("status") == "paused" }?.let { line(it, "sync.paused", false) }
}

/** Documents' way to a computer's Sync tab. Draws nothing when no computer of the reader's syncs. */
@Composable
internal fun DocsSyncChip(session: PageSession) {
    val actions = rememberActions()
    val read = readPage("docs-folder-sync", actions.version) { session.get("/api/v1/executors/folder-sync") }
    InboxLive(session, "docs:folder-sync", DOCS_LIVE_INTERVAL, read.loading) { actions.refresh() }
    if (read.accessLost) return
    val line = read.value?.let { docsSyncLine(session, it.rows("computers")) } ?: return
    NessieSection {
        NessieListRow(
            line.title,
            leading = NessieRowLeading.Icon(
                NessieIconName.Refresh, if (line.urgent) NessieTone.Warning else NessieTone.Neutral,
            ),
            accessory = NessieRowAccessory.Chevron,
            onClick = { session.open("/admin/computers/${segment(line.computerId)}?tab=sync") },
        )
    }
}
