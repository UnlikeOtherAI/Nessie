package works.nessie.chat

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import kotlinx.coroutines.delay
import works.nessie.ui.NessieTone

internal fun AutoLines.batchProgress(job: AutoValue): String = adminText(
    "taskSets.progress", "completed" to numeral(job["completedItems"].count),
    "total" to numeral(job["totalItems"].count))

internal fun AutoLines.batchReason(code: String): String =
    word(Auto.adminKey("taskSets.reasons." + code.lowercase()), adminText("taskSets.reasons.unknown"))

internal fun AutoLines.batchStatus(status: String): String = adminText("taskSets.statuses." + status)

/** The Batch jobs tab of Automations. */
@Composable
internal fun AutoBatchList(session: AdminSession, tabs: AutoLines.() -> Unit) {
    val list = remember(session) { AutoPages() }
    val path = list.path("/api/v1/tasks/task-sets")
    AutoLoad(path) { list.load(session, path) }
    AutoScreen(session, session.adminText("triggers.automations.title"), refresh = { list.load(session, path) }) {
        tabs()
        notice("batch-info", adminText("taskSets.list.subtitle"))
        button("create", adminText("taskSets.list.new"), primary = true) {
            session.open("/admin/automations/batch-jobs/new")
        }
        if (pending(list, adminText("taskSets.list.loadError"))) return@AutoScreen
        if (list.rows.isEmpty()) empty("empty", adminText("taskSets.list.empty"))
        for (job in list.rows) {
            val detail = Auto.joined(
                job["processor"]["model"].text, batchProgress(job), stamp(job["statusChangedAt"].text))
            row(job.id, job["name"].text, detail, batchStatus(job["status"].text)) { session.open(Auto.batch(job.id)) }
        }
        pager(list)
    }
}

/** One batch job: where it stands, its items, and its settings while it may be edited (`Batch.tsx`). */
@Composable
internal fun AutoBatch(session: AdminSession, id: String) {
    val page = remember(session, id) { AutoBatchPage(session, id) }
    page.Load()
    AutoScreen(
        session, page.job?.get("name")?.text ?: session.adminText("taskSets.detail.fallbackTitle"), page.sheet(),
        page::refresh) { page.lines(this) }
}

private class AutoBatchPage(private val session: AdminSession, private val id: String) {
    private val query = AutoQuery()
    private val rows = AutoPages()
    private val processors = AutoQuery()
    private val models = AutoLocalModels(session)
    private val work = AutoWork()
    private val itemSubmission = AutoWork()
    private val form = AutoSaver(session)
    private val items = AutoSaver(session)
    private var selected by mutableStateOf(Auto.filled(session.query["item"]))
    private var adding by mutableStateOf(false)
    private var editing by mutableStateOf(false)

    private val path = "/api/v1/tasks/task-sets/" + segment(id)
    val job: AutoValue? get() = query.data?.takeIf { it.id == id }
    private val status: String get() = job?.get("status")?.text.orEmpty()
    private val current: String get() = job?.get("currentItemId")?.text.orEmpty()
    private val editable: Boolean get() =
        status in listOf("draft", "ready", "paused", "blocked") && current.isEmpty()

    /** A finished job whose delivery is blocked keeps one field open: its receiver. */
    private val receiverOnly: Boolean get() =
        status == "completed" && job?.get("deliveryStatus")?.text == "blocked"

    /** Work that moves by itself is read again until it stands still. */
    private val moving: Boolean get() = status in ACTIVE || current.isNotEmpty() ||
        job?.get("deliveryStatus")?.text == "pending"
    private val hostId: String get() {
        val binding = job?.get("processor")?.get("localInferenceBindingId")?.text.orEmpty()
        if (binding.isEmpty()) return ""
        return processors.data?.items?.firstOrNull { it["localInferenceBindingId"].text == binding }
            ?.get("localInferenceHostId")?.text.orEmpty()
    }

    @Composable
    fun Load() {
        val moves = moving
        AutoLoad(moves) {
            query.load(session, path)
            while (moving) {
                delay(5_000)
                query.load(session, path)
            }
        }
        val pages = rows.path("$path/items")
        // Item pages are read again when the job moved.
        AutoLoad(pages, job?.get("completedItems"), current, job?.get("statusChangedAt")) {
            if (job != null) rows.load(session, pages)
        }
        AutoLoad { processors.load(session, "/api/v1/tasks/task-sets/processors") }
        val host = hostId
        AutoLoad(host) {
            while (host.isNotEmpty()) {
                models.load()
                delay(30_000)
            }
        }
    }

    suspend fun refresh() {
        query.load(session, path)
        rows.load(session, rows.path("$path/items"))
        if (hostId.isNotEmpty()) models.load()
    }

    private fun act(action: String) =
        work.run(action, session, session.adminText("taskSets.detail.taskSetUpdateError")) {
            query.replace(session.autoSend("POST", "$path/actions", autoObject("action" to action)))
        }

    // MARK: Lines

    fun lines(lines: AutoLines): Unit = with(lines) {
        val failed = adminText("taskSets.detail.loadError")
        if (pending(query, failed)) return@with
        val job = job ?: return@with empty("missing", failed)
        val stopping = status == "paused" && current.isNotEmpty()
        val skipped = job["skippedItems"].count
        row("progress", batchProgress(job), Auto.joined(
            job["objective"].text,
            if (stopping) adminText("taskSets.detail.waitingStop") else null,
            adminText("taskSets.detail.updated", "date" to stamp(job["statusChangedAt"].text)),
            if (skipped > 0) adminText("taskSets.detail.skipped", "count" to skipped) else null,
            separator = "\n"), batchStatus(status))
        Auto.filled(job["reason"].text)?.let { notice("reason", batchReason(it), NessieTone.Warning) }
        work.error?.let { notice("action-error", it, NessieTone.Danger) }
        actions(job)
        links(job)
        row("processor", adminText("taskSets.detail.processor", "model" to job["processor"]["model"].text),
            adminText("taskSets.detail.order"))
        if (editable) {
            row("edit", adminText("taskSets.detail.edit")) { editing = true }
        } else {
            if (receiverOnly) row("receiver-edit", adminText("taskSets.detail.changeReceiver")) { editing = true }
            row("configuration", adminText("taskSets.detail.configuration"),
                job["instructions"].text.ifEmpty { adminText("taskSets.detail.noInstructions") })
        }
        itemRows()
        if (hostId.isNotEmpty()) models.items(this, hostId)
    }

    private fun AutoLines.action(name: String, label: String, primary: Boolean = false, waiting: Boolean = false) =
        button(name, label, primary, danger = name == "cancel", disabled = work.busy || waiting) { act(name) }

    private fun AutoLines.actions(job: AutoValue) {
        if (status == "draft" || status == "ready") action("start", adminText("taskSets.detail.start"), true)
        // The server refuses Resume until the item that is stopping has let go.
        if (status == "paused" || status == "blocked") {
            action("resume", adminText("taskSets.detail.resume"), primary = true, waiting = current.isNotEmpty())
        }
        if (status == "completed" && job["deliveryStatus"].text == "blocked") {
            action("retry", adminText("taskSets.detail.retryDelivery"), true)
        }
        if (status == "draft" && job["source"].isNull) {
            button("add-item", adminText("taskSets.detail.addItem")) {
                itemSubmission.error = null
                adding = true
            }
        }
        if (status in ACTIVE) action("pause", adminText("taskSets.detail.pause"))
        if (status != "completed" && status != "cancelled") action("cancel", adminText("taskSets.detail.cancel"))
    }

    private fun AutoLines.links(job: AutoValue) {
        val now = current
        if (now.isNotEmpty()) button("current", adminText("taskSets.detail.openCurrent")) { selected = now }
        Auto.filled(job["source"]["pageId"].text)?.let { page ->
            row("input", adminText("taskSets.detail.openInput")) { session.open(Auto.document(page)) }
        }
        Auto.filled(job["outputPageId"].text)?.let { page ->
            row("output", adminText("taskSets.detail.openOutput")) { session.open(Auto.document(page)) }
        }
        val channel = Auto.filled(job["receiver"]["channelId"].text) ?: return
        row("receiver", adminText("taskSets.detail.openReceiver")) { session.open("/channels/" + segment(channel)) }
        val sent = adminText("taskSets.detail.deliveryStatuses." + job["deliveryStatus"].text)
        notice("delivery", adminText("taskSets.detail.receiverDelivery", "status" to sent))
    }

    private fun AutoLines.itemRows() {
        heading("items", adminText("taskSets.detail.items"))
        if (pending(rows, adminText("taskSets.detail.itemsError"), "items-")) return
        if (rows.rows.isEmpty()) return empty("empty", adminText("taskSets.detail.emptyItems"))
        for (item in rows.rows) {
            val title = Auto.filled(item["prompt"].text) ?: Auto.filled(item["sourceLocator"].text)
                ?: adminText("taskSets.detail.sourceRecord")
            row("item-" + item.id, "${item["sequence"].count} · $title",
                Auto.joined(item["sourceLocator"].text, stamp(item["statusChangedAt"].text)),
                batchStatus(item["status"].text)) { selected = item.id }
        }
        pager(rows)
    }

    // MARK: Sheets

    fun sheet(): AutoSheet? {
        val changed: () -> Unit = { autoLaunch { refresh() } }
        val open = selected
        val job = job
        return when {
            open != null -> AutoSheet(session.adminText("taskSets.detail.itemDialog"), close = {
                items.flush()
                selected = null
            }) {
                key(open) {
                    AutoBatchItem(session, id, open, editable, items, { selected = it }, changed) { selected = null }
                }
            }
            adding && status == "draft" && job != null && job["source"].isNull -> AutoSheet(
                session.adminText("taskSets.detail.addItemDialog"), locked = itemSubmission.busy,
                close = { if (!itemSubmission.busy) adding = false }) {
                AutoBatchItemEditor(session, id, null, items, itemSubmission, changed) { adding = false }
            }
            editing && (editable || receiverOnly) && job != null -> {
                val close = {
                    form.flush()
                    editing = false
                }
                val title = if (receiverOnly) session.adminText("taskSets.detail.changeReceiver") else
                    session.adminText("taskSets.detail.edit")
                AutoSheet(title, close = close) {
                    val fields = remember { AutoBatchForm(session, job, form, query::replace, close) }
                    fields.Load()
                    AutoItems(session.autoLines { fields.items(this) })
                }
            }
            hostId.isNotEmpty() -> models.sheet(hostId)
            else -> null
        }
    }

    private companion object {
        val ACTIVE = listOf("running", "waiting", "importing")
    }
}
