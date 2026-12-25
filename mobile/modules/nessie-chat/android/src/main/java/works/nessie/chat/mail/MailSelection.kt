package works.nessie.chat

import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalDensity
import org.json.JSONObject
import works.nessie.ui.*

/** Thread ids and folder ids are local to one mailbox. */
internal data class MailSelectionId(val account: AndroidMailAccount, val folder: String?, val thread: String)

private fun JSONObject.selectionId(account: AndroidMailAccount?, folder: String?): MailSelectionId? {
    val ref = obj("accountRef")
    val target = AndroidMailAccount(ref.text("source"), ref.text("accountId")).takeIf { it.valid }
        ?: account ?: return null
    if (segment(id).isBlank()) return null
    val source = text("folder").ifBlank { folder.takeIf { account != null }.orEmpty() }
    return MailSelectionId(target, source.ifEmpty { null }, id)
}

internal fun mailRowContext(
    label: String, scope: String, hasAttachments: Boolean, personalLabel: String, attachmentsLabel: String,
): List<String> = buildList {
    if (label.isNotBlank()) {
        add(label)
        if (scope.isEmpty() || scope == "personal") add(personalLabel)
    }
    if (hasAttachments) add(attachmentsLabel)
}

internal fun mailThreadStatus(
    count: Int, flagged: Boolean, replied: Boolean, forwarded: Boolean, replyLabel: String, forwardLabel: String,
): List<String> = buildList {
    if (count > 1) add("($count)")
    if (!flagged && replied) add(replyLabel)
    if (!flagged && forwarded) add(forwardLabel)
}

internal data class MailFlags(val unread: Boolean, val flagged: Boolean)

internal data class MailRetry(val action: String, val destinations: Map<AndroidMailAccount, String>) {
    val titleKey get() = when (action) {
        "flag" -> "Flag"
        "unflag" -> "Unflag"
        "mark_read" -> "Mark read"
        "mark_unread" -> "Mark unread"
        "trash" -> "Trash"
        "move" -> "Move"
        "archive" -> "Archive"
        else -> error("Unknown mail action")
    }
}

/** Loaded and selected identities belong to one mailbox search across all its cursors. */
internal class MailBatch {
    var editing by mutableStateOf(false)
    var selected by mutableStateOf<Map<MailSelectionId, MailFlags>>(emptyMap())

    var retry by mutableStateOf<MailRetry?>(null)
        private set

    fun begin(action: String, destinations: Map<AndroidMailAccount, String>) {
        if (editing) retry = MailRetry(action, destinations.toMap())
    }

    fun choose(items: Map<MailSelectionId, MailFlags>) {
        if (items.keys != selected.keys) retry = null
        selected = items
    }

    private val pages = linkedMapOf<String?, Map<MailSelectionId, MailFlags>>()

    fun loaded(cursor: String?, page: Map<MailSelectionId, MailFlags>) {
        // Later observations win when live updates shift a thread between pages.
        pages.remove(cursor)
        pages[cursor] = page
        if (editing) selected = refreshed(page)
    }

    fun selectAll(readable: Set<AndroidMailAccount>) {
        restrictTo(readable)
        choose(buildMap {
            putAll(selected)
            for (page in pages.values) putAll(page)
        })
    }

    fun forget(ids: Set<MailSelectionId>) {
        selected = selected - ids
        for (entry in pages.entries) entry.setValue(entry.value - ids)
    }

    fun confirmed(ids: Set<MailSelectionId>, action: String) {
        if (action in setOf("archive", "trash", "move")) return forget(ids)
        selected = selected - ids
        for (entry in pages.entries) {
            entry.setValue(entry.value.mapValues { (id, flags) ->
                if (id !in ids) flags else when (action) {
                    "flag", "unflag" -> flags.copy(flagged = action == "flag")
                    "mark_unread", "mark_read" -> flags.copy(unread = action == "mark_unread")
                    else -> flags
                }
            })
        }
    }

    fun reset() {
        pages.clear()
        clear()
    }

    fun clear() {
        selected = emptyMap()
        editing = false
        retry = null
    }

    fun restrictTo(readable: Set<AndroidMailAccount>) = retain { it in readable }
    fun remove(account: AndroidMailAccount) = retain { it != account }

    private fun retain(allowed: (AndroidMailAccount) -> Boolean) {
        selected = selected.filterKeys { allowed(it.account) }
        retry = retry?.takeIf { selected.isNotEmpty() }
            ?.let { it.copy(destinations = it.destinations.filterKeys(allowed)) }
        for (entry in pages.entries) entry.setValue(entry.value.filterKeys { allowed(it.account) })
    }

    fun refreshed(page: Map<MailSelectionId, MailFlags>): Map<MailSelectionId, MailFlags> =
        selected.mapValues { (id, flags) -> page[id] ?: flags }
}

internal fun mailBatches(ids: Set<MailSelectionId>) =
    ids.groupBy { it.account to it.folder }.values.flatMap { it.chunked(100) }

/** A 200 can cover only part of the request. A missing receipt never confirms delivery. */
internal fun JSONObject.confirmedMailThreads(): Set<String> {
    fun ids(key: String): Set<String> {
        val values = optJSONArray(key) ?: return emptySet()
        return (0 until values.length()).mapNotNull { values.opt(it) as? String }.toSet()
    }
    return ids("threadIds") - ids("failedThreadIds")
}

@Composable
internal fun MailThreadRows(
    session: PageSession, rows: List<JSONObject>, accounts: List<JSONObject>, account: AndroidMailAccount?,
    folder: String?, cursor: String?, batch: MailBatch, actions: PageActions,
    reading: MailSelectionId?, onRead: (MailSelectionId?) -> Unit,
) {
    val copy = session.copy
    val readable = accounts.filter { it.optBoolean("canRead") }.map { it.androidMailAccount() }.toSet()
    val items = rows.mapNotNull { item ->
        item.selectionId(account, folder)?.takeIf { it.account in readable }?.let { it to item }
    }.toMap()
    val editing = batch.editing
    var more by remember { mutableStateOf<MailSelectionId?>(null) }
    var moveTo by remember { mutableStateOf<Map<AndroidMailAccount, String>?>(null) }
    var movingSingle by remember { mutableStateOf<MailSelectionId?>(null) }
    val page = items.mapValues { (_, row) -> MailFlags(row.optBoolean("unread"), row.optBoolean("flagged")) }
    val refreshed = batch.refreshed(page).filterKeys { it.account in readable }
    LaunchedEffect(batch, cursor, rows, readable) {
        batch.loaded(cursor, page)
        MailListedRows.note(session, items)
    }
    val targets = if (editing) refreshed else page.filterKeys { it == (more ?: movingSingle) }
    val enabled = actions.busy == null
    fun organise(
        action: String, destinations: Map<AndroidMailAccount, String> = emptyMap(),
        ids: Set<MailSelectionId> = targets.keys,
    ) {
        val groups = mailBatches(ids.filterTo(mutableSetOf()) { it.account in readable })
        if (groups.isEmpty() || !enabled) return
        actions.submitRecovering("mail-batch", { session.mailFailure(it, "mail.actions.organiseFailed") }) {
            batch.begin(action, destinations)
            try {
                for (group in groups) {
                    if (editing) check(batch.selected.keys.containsAll(group))
                    val mailbox = group.first().account
                    val source = group.first().folder
                    val destination = if (action == "move") destinations.getValue(mailbox) else null
                    val body = mailThreadBody(group.map { it.thread }, action, source, destination)
                    val updated = session.post(mailbox.endpoint + "/threads/organise", body).confirmedMailThreads()
                    val confirmed = group.filterTo(mutableSetOf()) { it.thread in updated }
                    batch.confirmed(confirmed, action)
                    for (id in confirmed) MailListedRows.apply(session, id.account, id.thread, action)
                    if (reading != null && reading in confirmed && action in setOf("archive", "trash", "move")) {
                        onRead(null)
                    }
                    check(confirmed.size == group.size)
                }
                batch.clear()
            } finally {
                // Earlier mailboxes may have succeeded even when a later one failed.
                actions.refresh()
            }
        }
    }
    if (items.isNotEmpty() || editing) PageButton(copy(if (editing) "Done" else "Select"), enabled) {
        if (editing) batch.clear() else batch.editing = true
    }
    if (editing) {
        NessieText(copy("%lld selected", targets.size), role = NessieTextRole.LabelStrong)
        PageButton(copy("Select all"), enabled) { batch.selectAll(readable) }
    }
    val retry = batch.retry
    if (editing && targets.isNotEmpty() && retry != null && enabled) {
        // Preserve the operation even when the remaining rows would suggest the opposite toggle.
        PageButton(copy("Retry") + " · " + copy(retry.titleKey)) {
            organise(retry.action, retry.destinations)
        }
    } else if (targets.isNotEmpty() && (editing || more != null)) {
        val allRead = targets.values.none { it.unread }
        val flagged = targets.values.all { it.flagged }
        val entries = listOf(
            NessieMenuItem(copy(if (allRead) "Mark unread" else "Mark read"), enabled = enabled) {
                organise(if (allRead) "mark_unread" else "mark_read")
            },
            NessieMenuItem(copy(if (flagged) "Unflag" else "Flag"), enabled = enabled) {
                organise(if (flagged) "unflag" else "flag")
            },
            NessieMenuItem(copy("Move"), enabled = enabled) {
                movingSingle = if (editing) null else targets.keys.single()
                more = null
                moveTo = emptyMap()
            },
            NessieMenuItem(copy("Archive"), enabled = enabled) { organise("archive") },
            NessieMenuItem(copy("Trash"), destructive = true, enabled = enabled) { organise("trash") },
        )
        if (editing) NessieMenu(listOf(entries), copy("More actions")) { PageNote(copy("More actions")) }
        else NessieActions(copy("More actions"), true, { more = null }, entries)
    }
    // In a 227 dp reader column the timestamp can take the entire title line.
    val compact = reading != null || LocalDensity.current.fontScale > 1.15f
    for ((id, row) in items) key(id) {
        val chosen = editing && id in refreshed
        val ref = row.obj("accountRef")
        val attachments = row.optBoolean("hasAttachments")
        val context = mailRowContext(
            ref.text("label").ifBlank { ref.text("address") }.takeIf { account == null }.orEmpty(),
            ref.text("scope"), attachments, copy("Only you"), copy("Attachments"),
        )
        val date = copy.date(row.text("receivedAt"))
        val status = mailThreadStatus(row.optInt("messageCount", 1), row.optBoolean("flagged"),
            row.optBoolean("replied"), row.optBoolean("forwarded"), copy("Replied"), copy("Forwarded"))
        val subtitle = (status + context + row.text("from") + row.text("snippet"))
            .filter(String::isNotBlank).joinToString(" · ")
        val content: @Composable () -> Unit = {
            NessieListRow(
                title = row.text("subject").ifEmpty { session.mail("mail.noSubject") },
                subtitle = listOf(date.takeIf { compact }.orEmpty(), subtitle).filter(String::isNotBlank)
                    .joinToString("\n"),
                meta = date.takeUnless { compact },
                titleLines = if (compact) 3 else 2,
                subtitleLines = if (compact) 5 else if (context.isEmpty()) 2 else 3,
                leading = when {
                    row.optBoolean("flagged") -> NessieRowLeading.Icon(NessieIconName.Star)
                    attachments && !compact -> NessieRowLeading.Icon(NessieIconName.Paperclip)
                    else -> null
                },
                accessory = when {
                    chosen -> NessieRowAccessory.Check
                    editing || reading != null -> null
                    else -> NessieRowAccessory.Chevron
                },
                isSelected = chosen || !editing && id == reading,
                isEmphasized = row.optBoolean("unread"),
                onClick = if (!enabled) null else ({
                    if (editing) batch.choose(if (chosen) refreshed - id else refreshed + (id to page.getValue(id)))
                    else onRead(id)
                }),
            )
        }
        if (editing || !enabled) content() else {
            val unread = row.optBoolean("unread")
            NessieSwipeRow(
                leading = listOf(
                    NessieSwipeAction(copy(if (unread) "Mark read" else "Mark unread"), NessieIconName.Mail) {
                        organise(if (unread) "mark_read" else "mark_unread", ids = setOf(id))
                    },
                ),
                trailing = listOf(
                    NessieSwipeAction(copy("Archive"), NessieIconName.Archive) { organise("archive", ids = setOf(id)) },
                    NessieSwipeAction(copy("More actions"), NessieIconName.More) {
                        more = id
                    },
                ),
                content = content,
            )
        }
    }
    moveTo?.let { chosen ->
        val sources = targets.keys.map { it.account }.distinct()
        val next = sources.firstOrNull { it !in chosen } ?: return@let
        val mailbox = accounts.firstOrNull { it.androidMailAccount() == next }
        NessieSheet(
            copy("Move to…"), true, { moveTo = null; movingSingle = null }, subtitle = mailbox?.conversationLabel(),
        ) {
            MailFolders(session, next, actions) { target ->
                val updated = chosen + (next to target)
                if (sources.all { it in updated }) {
                    moveTo = null
                    organise("move", updated)
                    movingSingle = null
                } else moveTo = updated
            }
        }
    }
}
