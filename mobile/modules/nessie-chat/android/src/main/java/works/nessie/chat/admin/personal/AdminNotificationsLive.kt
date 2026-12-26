package works.nessie.chat

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import org.json.JSONObject
import works.nessie.ui.*

/**
 * Live progress: whether agents may show it on this person's phones, and what is there now, each with
 * Stop. It is started by asking an agent, so the words say how (docs/standards/live-progress.md).
 */
@Composable
internal fun AdminNotificationsLiveSwitch(
    session: AdminSession, allowed: Boolean, busy: Boolean, pushOn: Boolean, save: (Boolean) -> Unit,
) {
    val detail = session.adminText("settings.notifications.live.allowDescription")
    NessieSection(
        title = session.adminText("settings.notifications.live.title"),
        footer = session.adminText("settings.notifications.live.description"),
    ) {
        NessieSwitchRow(
            session.adminText("settings.notifications.live.allow"), allowed, save, detail = detail,
            isBusy = busy, lockedReason = if (pushOn) null else detail)
    }
}

/** `parentVersion` moves when the preferences change: switching it off takes away what is there. */
@Composable
internal fun AdminNotificationsLiveNow(session: AdminSession, parentVersion: Int) {
    val actions = rememberActions()
    AdvancedRead(
        session, "live-progress", session.adminText("settings.notifications.live.loadFailed"),
        version = actions.version + parentVersion, every = 10_000,
        load = { adminPersonalList(session, "/api/v1/messaging/live-progress") },
    ) { records ->
        if (records.isEmpty()) {
            AdminPersonalHint(session.adminText("settings.notifications.live.empty"))
        } else {
            NessieSection(title = session.adminText("settings.notifications.live.now")) {
                records.forEach { record ->
                    key(record.id) {
                        AdminLiveRow(session, record, actions.busy) {
                            actions.adminSave(
                                session, record.id, session.adminText("settings.notifications.live.stopFailed"),
                            ) { session.post("/api/v1/messaging/live-progress/${segment(record.id)}/stop") }
                        }
                    }
                }
            }
        }
    }
    AdminPersonalProblem(actions.error)
}

@Composable
private fun AdminLiveRow(session: AdminSession, record: JSONObject, busy: String?, onStop: () -> Unit) {
    val copy = rememberAdvancedCopy(session)
    val name = adminLiveName(session, copy, record)
    val label = session.adminText("settings.notifications.live.stopLabel", "name" to name)
    Row(verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.weight(1f)) {
            NessieListRow(
                name, subtitle = adminLiveStanding(session, copy, record),
                onClick = { session.open(record.text("path")) })
        }
        NessieButton(
            session.adminText("settings.notifications.live.stop"), onStop,
            Modifier.padding(end = NessieSpace.s16).semantics { contentDescription = label },
            size = NessieButtonSize.Compact, isLoading = busy == record.id, enabled = busy == null)
    }
}

/** What a person calls it by: the work's own name, or how many tickets it is. */
private fun adminLiveName(session: AdminSession, copy: AdvancedCopy, record: JSONObject): String {
    val title = record.optJSONObject("content")?.text("title").orEmpty()
    val tickets = record.optInt("ticketCount")
    return when {
        title.isNotEmpty() -> title
        tickets > 0 -> copy.adminCount("settings.notifications.live.ticketCount", tickets)
        else -> session.adminText("settings.notifications.live.checklist")
    }
}

/** Whose work it is and how it stands. */
private fun adminLiveStanding(session: AdminSession, copy: AdvancedCopy, record: JSONObject): String {
    val agent = record.text("agentName")
    val content = record.optJSONObject("content")
        ?: return agent + " · " + session.adminText("settings.notifications.live.starting")
    val total = content.optInt("total")
    val counted = arrayOf<Pair<String, Any?>>(
        "done" to copy.number(content.optInt("done")), "total" to copy.number(total))
    val parts = when {
        total == 0 -> ""
        content.text("parts") == "tickets" -> session.adminText("settings.notifications.live.tickets", *counted)
        else -> session.adminText("settings.notifications.live.steps", *counted)
    }
    // A built-in board column is named in the app's language.
    val key = content.text("detailKey")
    val step = if (key.isEmpty()) content.text("detail") else session.adminText("projects.boardNames.column.${key}")
    return listOf(agent, session.adminText("settings.notifications.live.state.${content.text("state")}"), parts, step)
        .filter { it.isNotEmpty() }.joinToString(" · ")
}
