package works.nessie.chat

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import kotlinx.coroutines.launch
import org.json.JSONObject
import works.nessie.ui.*

/** What a change names, in words: the web's `activity-presentation.ts` on the ticket. */
internal object TicketActivityWords {
    /** A thing with no name now reads as untitled, never as blank. */
    private fun PageSession.ref(value: JSONObject, store: TicketStore): String = when (value.text("kind")) {
        "user", "agent" -> who(value.text("kind"), value.text("userId").ifEmpty { value.text("agentId") }, store)
        "delegated" -> TicketWorkWords.delegatedName(this, value.obj("owner"))
        "status" -> projStatusLabel(value.text("value"))
        "priority" -> projPriorityLabel(value.text("value"))
        "date" -> TicketDay.label(value.text("value") + "T00:00:00Z").ifEmpty { value.text("value") }
        else -> value.text("name").ifEmpty { ticket("common.activity.untitled") }
    }

    /** A person or an agent a change names; "Someone" when no directory names them. */
    fun who(kind: String, id: String, store: TicketStore): String = when (kind) {
        "user", "agent" -> store.named(id) ?: store.session.ticket("common.activity.someone")
        else -> store.session.ticket("common.activity.someone")
    }

    private fun PageSession.list(values: List<JSONObject>, store: TicketStore): String =
        values.joinToString(", ") { ref(it, store) }

    /** What happened, as the words after the author's name. Each side is named only when the change has it. */
    fun change(session: PageSession, entry: JSONObject, store: TicketStore): String {
        with(session) {
            val from = entry.opt("from")?.takeUnless { it == JSONObject.NULL }?.let { ref(it as JSONObject, store) }
            val to = entry.opt("to")?.takeUnless { it == JSONObject.NULL }?.let { ref(it as JSONObject, store) }
            fun fromTo(noun: String): String = when {
                from != null && to != null -> ticket("common.activity.change.$noun.fromTo", "from" to from, "to" to to)
                to != null -> ticket("common.activity.change.$noun.to", "to" to to)
                from != null -> ticket("common.activity.change.$noun.from", "from" to from)
                else -> ticket("common.activity.change.$noun.none")
            }
            val added = entry.rows("added")
            val removed = entry.rows("removed")
            val kind = entry.text("kind")
            return when (kind) {
                "created" -> ticket("common.activity.change.created", "thing" to ticket("common.activity.thing.ticket"))
                "moved" -> fromTo("moved")
                "status_changed" -> fromTo("status")
                "priority_changed" -> fromTo("priority")
                "type_changed" -> fromTo("type")
                "epic_changed" -> fromTo("epic")
                "schedule_changed" -> fromTo("schedule")
                "assigned" -> to?.let { ticket("common.activity.change.assigned.to", "to" to it) }
                    ?: ticket("common.activity.change.assigned.none")
                "unassigned" -> from?.let { ticket("common.activity.change.unassigned.from", "from" to it) }
                    ?: ticket("common.activity.change.assigned.none")
                "labels_changed" -> listOf(
                    ticket("common.activity.change.labels.added", "added" to list(added, store))
                        .takeIf { added.isNotEmpty() },
                    ticket("common.activity.change.labels.removed", "removed" to list(removed, store))
                        .takeIf { removed.isNotEmpty() },
                ).filterNotNull().joinToString(" ").ifEmpty { ticket("common.activity.change.labels.none") }
                "file_added" -> if (added.isEmpty()) ticket("common.activity.change.file.addedNone")
                    else ticket("common.activity.change.file.added", "files" to list(added, store))
                "file_removed" -> if (removed.isEmpty()) ticket("common.activity.change.file.removedNone")
                else ticket("common.activity.change.file.removed", "files" to list(removed, store))
                else -> ticket("common.activity.change.$kind")
            }
        }
    }

    /** Who made a change. Nobody's picture for a connected board's sync or the platform: the name says which. */
    fun author(session: PageSession, actor: JSONObject, store: TicketStore): String = when (actor.text("kind")) {
        "user" -> who("user", actor.text("userId"), store)
        "agent" -> actor.text("name").ifEmpty { who("agent", actor.text("agentId"), store) }
        "delegated" -> TicketWorkWords.delegatedName(session, actor.obj("owner"))
        "source" -> session.ticket("common.activity.source")
        "system" -> session.ticket("common.activity.system")
        else -> session.ticket("common.activity.someone")
    }
}

/**
 * What changed on a ticket and who changed it, newest first (docs/standards/history-reads.md), 20 at
 * a time. The end of the list is part of the answer: it says when older changes are withheld.
 */
@Composable
internal fun TicketActivitySection(store: TicketStore) {
    val session = store.session
    val scope = rememberCoroutineScope()
    val entries = store.activity
    val closing = when (store.activityEnd) {
        "unavailable" -> session.ticket("common.activity.stopped")
        "history" -> session.ticket("common.activity.end.ticket")
        else -> ""
    }
    if (!store.chatTimeline) NessieSectionHeader(session.proj("common.activity.title"))
    when {
        entries.isEmpty() && "activity" in store.failures -> TicketFailure(
            session.ticket("common.activity.loadError"),
        ) {
            scope.launch { store.readHistory() }
        }
        entries.isEmpty() && store.activityUnread -> NessieSpinner()
        entries.isEmpty() -> NessieEmptyState(session.proj("common.activity.untitled"), icon = NessieIconName.History)
        else -> Column {
            entries.forEachIndexed { index, entry ->
                val work = entry.optJSONObject("work")
                NessieTimelineItem(
                    if (work != null) TicketWorkWords.historyLine(session, work)
                    else TicketActivityWords.author(session, entry.obj("actor"), store) + " " +
                        TicketActivityWords.change(session, entry, store),
                    modifier = Modifier.padding(horizontal = NessieSpace.s16),
                    meta = if (work == null) session.copy.date(entry.text("at")) else null,
                    isLast = index == entries.lastIndex && store.activityNext == null,
                ) {
                    if (entry.text("comment").isNotEmpty()) NessieText(entry.text("comment"))
                }
            }
            if (store.activityNext != null) {
                NessieLoadMore(
                    NessiePagingState.More, onClick = { scope.launch { store.readHistory(older = true) } },
                    title = session.ticket("common.activity.showMore"),
                )
            }
            if (closing.isNotEmpty()) {
                NessieText(
                    closing, role = NessieTextRole.Footnote, color = NessieColorRole.InkSubtle,
                    modifier = Modifier.padding(horizontal = NessieSpace.s32, vertical = NessieSpace.s8),
                )
            }
        }
    }
}
