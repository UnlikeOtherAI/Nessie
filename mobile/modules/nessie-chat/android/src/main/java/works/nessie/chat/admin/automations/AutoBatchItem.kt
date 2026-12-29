package works.nessie.chat

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import works.nessie.ui.NessieTone

private val EDITABLE = listOf("pending", "failed", "blocked_dependency")

/** One item of a batch job: what it does, what came of it, and its editor (`BatchItem.tsx`). */
@Composable
internal fun AutoBatchItem(
    session: AdminSession, jobId: String, itemId: String, editable: Boolean, saver: AutoSaver,
    select: (String) -> Unit, changed: () -> Unit, close: () -> Unit,
) {
    val query = remember { AutoQuery() }
    val work = remember { AutoWork() }
    var editing by remember { mutableStateOf(false) }
    val base = "/api/v1/tasks/task-sets/" + segment(jobId)
    val path = base + "/items/" + segment(itemId)
    AutoLoad(path) { query.load(session, path) }
    val item = query.data
    val status = item?.get("status")?.text.orEmpty()
    val canEdit = editable && status in EDITABLE
    if (editing && item != null && canEdit) {
        return AutoBatchItemEditor(session, jobId, item, saver, work, changed) {
            editing = false
            autoLaunch { query.reload(session) }
        }
    }
    val act = { action: String ->
        work.run(action, session, session.adminText("taskSets.item.updateError")) {
            session.autoSend("POST", "$base/actions", autoObject("action" to action, "itemId" to itemId))
            query.reload(session)
            changed()
        }
    }
    AutoItems(session.autoLines {
        val failed = adminText("taskSets.item.loadError")
        if (pending(query, failed)) return@autoLines
        if (item == null || item.id != itemId) return@autoLines empty("missing", failed)
        row("status", batchStatus(status), adminText("taskSets.item.updated",
            "date" to stamp(item["statusChangedAt"].text), "count" to item["attempts"].count))
        Auto.filled(item["sourceLocator"].text)?.let { notice("source", it) }
        Auto.filled(item["reason"].text)?.let { notice("reason", batchReason(it), NessieTone.Warning) }
        row("prompt", adminText("taskSets.item.instructions"), item["prompt"].text)
        if (!item["input"].isNull) row("input", adminText("taskSets.item.input"), item["input"].pretty())
        item["dependencies"].strings.forEachIndexed { index, id ->
            row("prerequisite-$id", adminText("taskSets.item.openPrerequisite", "number" to index + 1)) { select(id) }
        }
        if (!item["result"].isNull) row("result", adminText("taskSets.item.result"), item["result"].text)
        Auto.filled(item["outputPageId"].text)?.let { page ->
            row("output", adminText("taskSets.item.openResult")) { session.open(Auto.document(page)) }
        }
        if (editable && status in listOf("failed", "blocked_dependency")) {
            button("retry", adminText("taskSets.item.retry"), primary = true, disabled = work.busy) { act("retry") }
            button("skip", adminText("taskSets.item.skip"), disabled = work.busy) { act("skip") }
        }
        work.error?.let { notice("error", it, NessieTone.Danger) }
        if (canEdit) button("edit", adminText("taskSets.item.edit"), disabled = work.busy) { editing = true }
        button("close", adminText("common.close"), run = close)
    })
}

/**
 * The instructions, input and prerequisites of an item. A new one is added with one button; an existing one saves as
 * it changes (`useTaskItemForm`).
 */
@Composable
internal fun AutoBatchItemEditor(
    session: AdminSession, jobId: String, item: AutoValue?, saver: AutoSaver, work: AutoWork,
    changed: () -> Unit, close: () -> Unit,
) {
    val editor = remember { AutoItemDraft(session, jobId, item, saver, work, changed, close) }
    editor.Load()
    AutoItems(session.autoLines { editor.items(this) })
}

private class AutoItemDraft(
    private val session: AdminSession, jobId: String, private val item: AutoValue?, private val saver: AutoSaver,
    private val work: AutoWork, private val changed: () -> Unit, private val close: () -> Unit,
) {
    private val given = item?.get("input") ?: AutoValue.NULL
    private var prompt by mutableStateOf(item?.get("prompt")?.text.orEmpty())
    private var json by mutableStateOf(!given.isNull && !given.isText)
    private var input by mutableStateOf(if (given.isNull) "" else given.pretty())
    private var dependencies by mutableStateOf(item?.get("dependencies")?.strings.orEmpty())
    private var attempted by mutableStateOf(false)
    private val touched = mutableSetOf<String>()
    private val clientKey = Auto.uuid()
    private val earlier = AutoPages()
    private val base = "/api/v1/tasks/task-sets/" + segment(jobId) + "/items"

    /** The input as the API takes it; null while JSON does not parse yet. */
    private val value: AutoValue? get() =
        if (json && input.isNotBlank()) AutoValue.parse(input) else AutoValue.of(input)

    @Composable
    fun Load() {
        val path = earlier.path(base)
        AutoLoad(path) { earlier.load(session, path) }
    }

    fun items(lines: AutoLines): Unit = with(lines) {
        val missing = when {
            prompt.isNotBlank() -> null
            item != null -> adminText("taskSets.item.instructionsRequired")
            attempted -> adminText("taskSets.item.addInstructionsRequired")
            else -> null
        }
        field("prompt", adminText("taskSets.item.instructions"), prompt, area = true, error = missing, required = true,
            disabled = work.busy, limit = 32_000) {
            prompt = it
            edited("prompt", typed = true)
        }
        select("type", adminText("taskSets.item.inputType"), if (json) "json" else "text", listOf(
            "text" to adminText("taskSets.item.text"), "json" to adminText("taskSets.item.json")),
            disabled = work.busy) {
            json = it == "json"
            edited("input")
        }
        field("input", adminText("taskSets.item.inputData"), input, area = true, verbatim = json, disabled = work.busy,
            error = if (value == null) adminText("taskSets.item.jsonInvalid") else null) {
            input = it
            edited("input", typed = true)
        }
        heading("prerequisites", adminText("taskSets.item.addPrerequisite"), adminText("taskSets.item.dependencyHelp"))
        earlierItems()
        if (dependencies.isNotEmpty()) heading("selected", adminText("taskSets.item.selectedPrerequisites"))
        for (id in dependencies) {
            val named = earlier.rows.firstOrNull { it.id == id }?.get("prompt")?.text.orEmpty()
            val title = named.ifEmpty { adminText("taskSets.item.itemId", "id" to id.take(8)) }
            row("remove-$id", title, menu = if (work.busy) emptyList() else listOf(
                AutoChoice("remove", adminText("taskSets.item.remove"), danger = true) {
                    dependencies = dependencies - id
                    edited("dependencies")
                }))
        }
        if (item == null) {
            work.error?.let { notice("failure", it, NessieTone.Danger) }
            val label = if (work.busy) adminText("taskSets.item.adding") else adminText("taskSets.item.add")
            button("create", label, primary = true, disabled = work.busy || value == null, run = ::create)
            button("close", adminText("common.cancel"), disabled = work.busy, run = close)
        } else {
            status(saver)
            button("close", adminText("common.close")) {
                saver.flush()
                close()
            }
        }
    }

    private fun AutoLines.earlierItems() {
        if (pending(earlier, adminText("taskSets.item.earlierError"), "earlier-")) return
        val before = item?.get("sequence")?.count ?: Int.MAX_VALUE
        for (row in earlier.rows) {
            if (row["sequence"].count >= before || row.id in dependencies) continue
            val content = Auto.filled(row["sourceLocator"].text) ?: row["prompt"].text.take(80)
            button("add-" + row.id, adminText("taskSets.item.itemSequence", "sequence" to row["sequence"].count,
                "content" to content), disabled = work.busy) {
                dependencies = dependencies + row.id
                edited("dependencies")
            }
        }
        pager(earlier, "earlier-pager")
    }

    /** An existing item is saved now, or when typing rests. It keeps what it had while the change does not hold. */
    private fun edited(field: String, typed: Boolean = false) {
        touched += field
        if (item == null) return
        val value = value
        if (prompt.isBlank() || value == null) return saver.forget()
        var patch = autoObject()
        if ("prompt" in touched) patch = patch.setting("prompt", prompt)
        if ("input" in touched) patch = patch.setting("input", value)
        if ("dependencies" in touched) patch = patch.setting("dependencies", dependencies)
        saver.save(typed) { through ->
            through.autoSend("PATCH", base + "/" + segment(item.id), patch)
            changed()
        }
    }

    private fun create() {
        val value = value ?: return
        if (prompt.isBlank()) {
            attempted = true
            return
        }
        val entry = autoObject(
            "clientKey" to clientKey, "prompt" to prompt, "dependencies" to dependencies, "input" to value)
        work.run("create", session) {
            session.autoSend("POST", base, autoObject("items" to listOf(entry)))
            changed()
            close()
        }
    }
}
