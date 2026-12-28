package works.nessie.chat

import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import works.nessie.ui.NessieTone

/** The form of a batch job that does not exist yet. */
@Composable
internal fun AutoNewBatch(session: AdminSession) {
    var visible by remember(session) { mutableStateOf(false) }
    val visibility = visibleReadKey()
    DisposableEffect(session, visibility) {
        visible = visibility != null
        onDispose { visible = false }
    }
    val form = remember(session) {
        AutoBatchForm(session, null, AutoSaver(session), { if (visible) session.open(Auto.batch(it.id)) }, {})
    }
    form.Load()
    AutoScreen(session, session.adminText("taskSets.create.title")) { form.items(this) }
}

/** A batch job's form. A new job has one button; an existing one saves as it changes (`BatchForm.tsx`). */
internal class AutoBatchForm(
    private val session: AdminSession,
    /** The job being edited; null for a new one. */
    private val job: AutoValue?,
    private val saver: AutoSaver,
    private val saved: (AutoValue) -> Unit,
    private val close: () -> Unit,
) {
    private var draft by mutableStateOf(if (job == null) AutoBatchDraft.from(session.query) else AutoBatchDraft.of(job))
    private var invalid by mutableStateOf(emptySet<String>())
    private var written = draft.input
    private val processors = AutoQuery()
    private val agents = AutoQuery()
    private val channels = AutoQuery()
    private val page = AutoQuery()
    private val files = AutoDocumentPicker(folder = false)
    private val folders = AutoDocumentPicker(folder = true)
    private val work = AutoWork()

    private val locked = job != null && (job["totalItems"].count > 0 || job["status"].text != "draft")

    /** A finished job is only edited to replace the receiver its delivery is blocked on. */
    private val receiverOnly = job != null && job["status"].text == "completed"
    private val sourcePage: String get() = draft.source["pageId"].text
    private val source: AutoValue? get() = page.data?.takeIf { sourcePage.isNotEmpty() && it.id == sourcePage }
    private val sourceSpace: String get() = source?.get("spaceId")?.text.orEmpty()

    private fun conversations(agentId: String): List<AutoValue> = AutoBatchDraft.receiverChannels(
        channels.data?.items.orEmpty(), agents.data?.items.orEmpty().firstOrNull { it.id == agentId })

    @Composable
    fun Load() {
        AutoLoad { processors.load(session, "/api/v1/tasks/task-sets/processors") }
        AutoLoad { agents.load(session, "/api/v1/agents?scope=all") }
        val receives = !draft.receiver.isNull
        AutoLoad(receives) { if (receives) channels.load(session, "/api/v1/messaging/channels") }
        AutoLoad(sourcePage) {
            page.load(session, if (sourcePage.isEmpty()) null else "/api/v1/knowledge/pages/" + segment(sourcePage))
        }
        files.Load(session, sourceSpace)
        folders.Load(session, draft.output["spaceId"].text, enabled = draft.kind != "journal")
    }

    // MARK: Changes

    private fun change(typed: Boolean = false, edit: (AutoBatchDraft) -> AutoBatchDraft) {
        if (work.busy) return
        draft = edit(draft)
        if (job == null) {
            invalid = invalid.intersect(draft.invalid)
            return
        }
        invalid = draft.invalid
        if (invalid.isNotEmpty()) return saver.forget()
        val input = draft.input
        saver.save(typed) { through ->
            val changed = input.fields.filter { (name, value) -> written[name] != value }
            if (changed.isNotEmpty()) {
                val path = "/api/v1/tasks/task-sets/" + segment(job.id)
                val answer = through.autoSend("PATCH", path, AutoValue.of(changed))
                written = input
                saved(answer)
            }
        }
    }

    private fun create() {
        invalid = draft.invalid
        if (invalid.isNotEmpty()) return
        val input = draft.input
        work.run("create", session) {
            val answer = session.autoSend("POST", "/api/v1/tasks/task-sets", input)
            draft = AutoBatchDraft()
            saved(answer)
        }
    }

    private fun problem(field: String): String? =
        if (field in invalid) session.adminText("taskSets.form.checkField") else null

    private fun AutoLines.refused(field: String) {
        problem(field)?.let { notice("$field-error", it, NessieTone.Danger) }
    }

    private fun AutoLines.text(
        id: String, label: String, value: String, area: Boolean = false, detail: String? = null,
        required: Boolean = false, disabled: Boolean = false, limit: Int = 32_000,
        apply: AutoBatchDraft.(String) -> AutoBatchDraft,
    ) = field(
        id, label, value, area, detail = detail, error = problem(id), required = required,
        disabled = disabled || work.busy,
        limit = limit) { next -> change(typed = true) { it.apply(next) } }

    // MARK: Lines

    fun items(lines: AutoLines): Unit = with(lines) {
        if (receiverOnly) notice("receiver-only", adminText("taskSets.form.receiverOnly")) else workSections()
        receiver()
        if (job == null) {
            work.error?.let { notice("error", it, NessieTone.Danger) }
            val label = if (work.busy) adminText("taskSets.form.creating") else adminText("taskSets.create.submit")
            button("create", label, primary = true, disabled = work.busy, run = ::create)
        } else {
            status(saver)
            button("done", adminText("common.close"), run = close)
        }
    }

    private fun AutoLines.workSections() {
        text("name", adminText("taskSets.form.name"), draft.name, required = true, limit = 200) { copy(name = it) }
        text("objective", adminText("taskSets.form.objective"), draft.objective, area = true, required = true) {
            copy(objective = it)
        }
        text("instructions", adminText("taskSets.form.instructions"), draft.instructions, area = true,
            detail = adminText("taskSets.form.instructionsHelp")) { copy(instructions = it) }
        processor()
        limits()
        source()
        output()
    }

    private fun AutoLines.processor() {
        if (pending(processors, adminText("taskSets.form.processorsError"), "processors-")) return refused("processor")
        val all = processors.data?.items.orEmpty()
        val options = all.filter {
            it["setupUrl"].text.isEmpty() || it["localInferenceBindingId"].text.isNotEmpty()
        }
        val keys = listOf("provider", "model", "localInferenceBindingId", "modelSubscriptionId")
        val selected = options.firstOrNull { option -> keys.all { option[it].text == draft.processor[it].text } }
        val none = "" to adminText("taskSets.form.chooseProcessor")
        select("processor", adminText("taskSets.form.processorModel"), selected?.id.orEmpty(),
            listOf(none) + options.map { option ->
                option.id to Auto.joined(option["label"].text, option["resourceLabel"].text,
                    if (option["available"].yes) null else adminText("taskSets.form.unavailable"))
            }, disabled = work.busy) { id ->
            val option = options.firstOrNull { it.id == id }
            var next = AutoBatchDraft.EMPTY
            for (name in keys) option?.get(name)?.takeIf { it.text.isNotEmpty() }?.let { next = next.setting(name, it) }
            change { it.copy(processor = next) }
        }
        notice("processor-help", Auto.joined(adminText("taskSets.form.processorHelp"), selected?.get("reason")?.text,
            separator = "\n"))
        if (all.any { it["source"].text == "local" && it["setupUrl"].text.isNotEmpty() }) {
            row("setup", adminText("taskSets.form.localSetup")) { session.open("/admin/computers") }
        }
        refused("processor")
    }

    private fun AutoLines.limits() {
        select("search", adminText("taskSets.form.researchTools"), draft.search, listOf(
            "none" to adminText("taskSets.form.noResearch"),
            "processor" to adminText("taskSets.form.configuredSearch"),
        ), disabled = work.busy) { next -> change { it.copy(search = next) } }
        select("parallel", adminText("taskSets.form.parallel"), draft.parallel.toString(),
            (1..32).map { "$it" to "$it" }, disabled = work.busy) { next ->
            change { it.copy(parallel = next.toIntOrNull() ?: 1) }
        }
        notice("parallel-help", adminText("taskSets.form.parallelHelp"))
        select("attempts", adminText("taskSets.form.maxAttempts"), draft.attempts.toString(),
            (1..10).map { "$it" to "$it" }, disabled = work.busy) { next ->
            change { it.copy(attempts = next.toIntOrNull() ?: 3) }
        }
        notice("attempts-help", adminText("taskSets.form.maxAttemptsHelp"))
    }

    private fun AutoLines.source() {
        heading("source", adminText("taskSets.form.input"), adminText("taskSets.source.intro"))
        if (locked) notice("locked", adminText("taskSets.form.sourceLocked"))
        files.items(this, adminText("taskSets.source.inputFile"), sourcePage, sourceSpace, locked || work.busy) { _, page ->
            page?.let { AutoBatchDraft.source(it) }?.let { next -> change { it.copy(source = next) } }
        }
        if (!draft.source.isNull) {
            selection()
        } else if (!locked) {
            row("upload", adminText("taskSets.source.upload")) { session.open("/knowledge-base") }
        }
        refused("source")
    }

    private fun AutoLines.selection() {
        val format = draft.source["format"].text
        val opened = sourcePage
        row("open-source", source?.get("title")?.text ?: adminText("taskSets.source.openInput")) {
            session.open(Auto.document(opened))
        }
        if (locked || work.busy) {
            row("format", adminText("taskSets.source.format"), format.uppercase())
        } else {
            button("manual", adminText("taskSets.source.manual")) { change { it.copy(source = AutoValue.NULL) } }
            select("format", adminText("taskSets.source.format"), format,
                AutoBatchDraft.FORMATS.map { it to it.uppercase() }) { next ->
                change { it.copy(source = it.source.setting("format", next)) }
            }
        }
        fun field(key: String, label: String, detail: String?) = text(
            "source-$key", label, draft.selection(key), detail = detail, required = key == "table",
            disabled = locked) { select(key, it) }
        if (format == "xlsx") {
            field("sheet", adminText("taskSets.source.worksheet"), adminText("taskSets.source.worksheetHelp"))
        }
        if (format == "sqlite") field("table", adminText("taskSets.source.table"), null)
        if (format == "json") {
            field("recordPath", adminText("taskSets.source.recordPath"), adminText("taskSets.source.recordPathHelp"))
        }
        if (format in listOf("csv", "tsv", "xlsx")) {
            field("headerRow", adminText("taskSets.source.headerRow"), adminText("taskSets.source.headerHelp"))
        }
        field("firstRow", adminText("taskSets.source.firstRow"), adminText("taskSets.source.firstHelp"))
        field("lastRow", adminText("taskSets.source.lastRow"), adminText("taskSets.source.lastHelp"))
        field("keyField", adminText("taskSets.source.keyField"), adminText("taskSets.source.keyHelp"))
        text("mapping", adminText("taskSets.source.inputFields"), draft.sourceFields, area = true,
            detail = adminText("taskSets.source.fieldsHelp"), disabled = locked) { copy(sourceFields = it) }
    }

    private fun AutoLines.output() {
        val output = draft.output
        select("output", adminText("taskSets.output.saveAs"), draft.kind, listOf(
            "journal" to adminText("taskSets.output.journal"),
            "documents" to adminText("taskSets.output.documents"),
            "spreadsheet" to adminText("taskSets.output.spreadsheet"),
        ), disabled = work.busy) { next ->
            var fresh = autoObject("kind" to next)
            if (next != "journal") fresh = fresh.setting("spaceId", "")
            if (next == "documents") fresh = fresh.setting("format", "text")
            if (next == "spreadsheet") fresh = fresh.setting("fields", emptyMap<String, Any?>())
            change { it.copy(output = fresh) }
        }
        if (draft.kind != "journal") {
            folders.items(
                this, adminText("taskSets.output.folder"), output["parentId"].text, output["spaceId"].text,
                disabled = work.busy,
            ) { space, page ->
                change { it.copy(output = it.output.setting("spaceId", space).setting("parentId", page?.id)) }
            }
        }
        if (draft.kind == "documents") {
            select("output-format", adminText("taskSets.output.format"), output["format"].text, listOf(
                "text" to adminText("taskSets.output.text"), "jsonl" to adminText("taskSets.output.jsonl"),
            ), disabled = work.busy) { next -> change { it.copy(output = it.output.setting("format", next)) } }
        }
        if (draft.kind == "spreadsheet") {
            val appends = output["appendToSource"].yes
            val excel = draft.source["format"].text == "xlsx" && draft.selection("sheet").isNotEmpty() &&
                draft.selection("headerRow").isNotEmpty()
            val append = { change { it.copy(output = it.output.setting("appendToSource", !appends)) } }
            toggle("append", adminText("taskSets.output.originalColumns"), appends,
                adminText("taskSets.output.originalHelp"), if (!work.busy && (appends || excel)) append else null)
            text("columns", adminText("taskSets.output.resultColumns"), draft.resultColumns, area = true,
                detail = adminText("taskSets.output.columnsHelp")) { copy(resultColumns = it) }
        }
        refused("output")
    }

    private fun AutoLines.receiver() {
        val receiver = draft.receiver
        heading("receiver", adminText("taskSets.form.receiverOptional"), adminText("taskSets.form.receiverHelp"))
        if (!pending(agents, adminText("taskSets.form.agentsError"), "agents-")) {
            val none = "" to adminText("taskSets.form.noReceiver")
            select("agent", adminText("taskSets.form.receiverAgent"), receiver["agentId"].text,
                listOf(none) + agents.data?.items.orEmpty().map {
                    it.id to it["name"].text + " · " + it.id.take(8)
                }, disabled = work.busy) { next ->
                // A conversation the newly chosen agent is not in is dropped with the old agent.
                val kept = conversations(next).firstOrNull { it.id == receiver["channelId"].text }?.id.orEmpty()
                val chosen = if (next.isEmpty()) AutoValue.NULL else autoObject(
                    "agentId" to next, "channelId" to kept, "instructions" to receiver["instructions"].text)
                change { it.copy(receiver = chosen) }
            }
        }
        if (receiver.isNull) return refused("receiver")
        if (!pending(channels, adminText("taskSets.form.conversationsError"), "channels-")) {
            val none = "" to adminText("taskSets.form.chooseConversation")
            val offered = conversations(receiver["agentId"].text)
            val chosen = offered.firstOrNull { it.id == receiver["channelId"].text }?.id.orEmpty()
            select("channel", adminText("taskSets.form.receiverConversation"), chosen,
                listOf(none) + offered.map { it.id to it["label"].text }, disabled = work.busy) { next ->
                change { it.receive("channelId", next) }
            }
            if (offered.isEmpty()) notice("channel-none", adminText("taskSets.form.noEligibleConversation"))
        }
        text("receiver-notes", adminText("taskSets.form.receiverInstructions"), receiver["instructions"].text,
            area = true, required = true) { receive("instructions", it) }
        refused("receiver")
    }
}
