package works.nessie.chat

import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import kotlinx.coroutines.*
import org.json.JSONObject
import works.nessie.ui.*

@Composable
internal fun InvoiceDraftEditor(session: PageSession, sessionId: String, id: String, actions: PageActions) {
    val context = LocalContext.current
    FinanceRead(session, actions, { session.draftSnapshot(context, sessionId, id) }) { snapshot, valid ->
        if (snapshot.state.isNotEmpty()) {
            NessieErrorState(session.draftText("states." + snapshot.state), onRetry = actions::refresh)
        } else key(snapshot.workspace.books.entities.id) {
            DraftEditor(snapshot, valid, actions::refresh)
        }
    }
}

private enum class DraftOperation { Check, Retry, Delete, Save }

private class DraftEditing(initial: DraftSnapshot, val scope: CoroutineScope) {
    var buffer by mutableStateOf(initial.initial)
    var accepted by mutableStateOf(initial.record)
    var busy by mutableStateOf(false)
    var state by mutableStateOf("")
    var picking by mutableStateOf("")
    var deleting by mutableStateOf(false)
    private var writing: Job? = null
    val pending get() = buffer.attempt != null
    val changed get() = !buffer.content.normalized().financeSame(accepted?.obj("content"))

    fun compare(record: JSONObject?) {
        if (busy || record == null || record.getLong("revision") < (accepted?.optLong("revision") ?: 0L)) return
        accepted = record
        if (!pending && record.getLong("revision") != buffer.revision) state = "conflict"
    }

    fun change(value: DraftBuffer, workspace: DraftWorkspace, valid: () -> Boolean) {
        if (busy || !valid() || state in setOf("gone", "conflict")) return
        buffer = value
        if (!pending && state != "storage") state = ""
        writing?.cancel()
        writing = scope.launch {
            try { workspace.persist(value) } catch (cancelled: CancellationException) { throw cancelled }
            catch (_: Exception) { if (isActive && valid()) state = "storage" }
        }
    }

    fun store(workspace: DraftWorkspace, valid: () -> Boolean, value: DraftBuffer, complete: () -> Unit) {
        if (busy || !valid()) return
        writing?.cancel()
        busy = true
        scope.launch {
            try {
                workspace.persist(value)
                if (valid()) {
                    busy = false
                    complete()
                }
            } catch (cancelled: CancellationException) { throw cancelled }
            catch (_: Exception) { if (valid()) state = "storage" }
            finally { busy = false }
        }
    }

    fun perform(operation: DraftOperation, workspace: DraftWorkspace, current: () -> Boolean) {
        if (!current() || busy || state in setOf("gone", "conflict")) return
        if (!pending) {
            if (operation != DraftOperation.Save && operation != DraftOperation.Delete) return
            val delete = operation == DraftOperation.Delete
            val right = if (delete) "revoke" else if (buffer.revision == 0L) "create" else "edit"
            if (!workspace.actions.optBoolean(right) || (!delete && buffer.content.issues().isNotEmpty())) return
            buffer = buffer.copy(attempt = buffer.request(workspace.id, delete))
        }
        writing?.cancel()
        busy = true
        scope.launch {
            try {
                if (operation != DraftOperation.Check) workspace.persist(buffer)
                val result = workspace.perform(buffer, operation == DraftOperation.Check, current)
                if (!current()) return@launch
                if (result == null) {
                    workspace.persist(null)
                    state = "gone"
                } else {
                    accepted = result
                    if (result.getLong("revision") != buffer.revision + 1) throw DraftStateError("conflict")
                    val unchanged = buffer.content.normalized().financeSame(buffer.attempt?.optJSONObject("content"))
                    val content = if (unchanged) DraftContent(result.obj("content")) else buffer.content
                    val next = buffer.copy(content = content, revision = result.getLong("revision"), attempt = null)
                    workspace.persist(next)
                    buffer = next
                    state = ""
                }
            } catch (error: Exception) {
                if (current()) {
                    state = draftFailure(error)
                    if (state == "conflict") {
                        try { accepted = workspace.read() } catch (cancelled: CancellationException) { throw cancelled }
                        catch (_: Exception) { /* Keep the conflict visible until the next authorized read. */ }
                    }
                }
            } finally { busy = false }
        }
    }
}

@Composable
private fun DraftEditor(snapshot: DraftSnapshot, valid: () -> Boolean, refresh: () -> Unit) {
    val workspace = snapshot.workspace
    val session = workspace.session
    val scope = rememberCoroutineScope()
    val editing = remember { DraftEditing(snapshot, scope) }
    val buffer = editing.buffer
    val permissions = workspace.actions
    val permitted = permissions.optBoolean(if (buffer.revision == 0L) "create" else "edit")
    val editable = permitted && editing.state !in setOf("conflict", "gone")
    val issues = remember(buffer.content) { buffer.content.issues() }
    var tab by remember { mutableStateOf(session.uri.getQueryParameter("tab") ?: "parties") }
    var previous by remember { mutableStateOf(false) }
    val latest by rememberUpdatedState(workspace)
    val current by rememberUpdatedState(valid)
    fun perform(operation: DraftOperation) = editing.perform(operation, latest) { current() }
    fun update(next: DraftBuffer) { if (editable) editing.change(next, latest) { current() } }
    LaunchedEffect(snapshot.record) { editing.compare(snapshot.record) }
    LaunchedEffect(Unit) { if (editing.pending) perform(DraftOperation.Check) }
    LaunchedEffect(buffer, editable, editing.deleting, editing.picking, editing.state) {
        delay(1500)
        if (!editing.busy && !editing.pending && editing.state.isEmpty() && editable && editing.changed &&
            issues.isEmpty() && !editing.deleting && editing.picking.isEmpty()) perform(DraftOperation.Save)
    }
    when {
        editing.state == "gone" -> NessieNotice(session.draftText("states.gone"))
        editing.picking.isNotEmpty() && editable -> {
            NessieButton(session.draftText("cancel"), { editing.picking = "" })
            CustomerDirectory(session, rememberActions(), personOnly = editing.picking == "deliveryContact", allowCreation = true) { row ->
                val slot = editing.picking
                if (slot.isNotEmpty() && valid()) {
                    update(buffer.copy(content = buffer.content.select(slot, row.data.text("role"), row.data.obj("reference")),
                        suggestion = if (slot == "billTo") null else buffer.suggestion))
                    editing.picking = ""
                }
            }
        }
        else -> {
            DraftControls(workspace, editing, permitted, issues, valid, refresh, ::perform) { tab = it }
            if (buffer.previous.isNotEmpty()) NessiePageMargin {
                NessieDisclosure(session.draftText("previousWords"), previous, { previous = it }) {
                    NessieNotice(session.draftText("previousHint"))
                    for (content in buffer.previous) DraftPrevious(session, content)
                }
            }
            when {
                editing.deleting -> NessieSection(title = session.draftText("deleteTitle")) {
                    NessieNotice(session.draftText("deleteBody"), tone = NessieTone.Warning)
                    NessieButton(session.draftText("delete"), { editing.deleting = false; perform(DraftOperation.Delete) },
                        destructive = true, enabled = !editing.busy)
                    NessieButton(session.draftText("cancel"), { editing.deleting = false })
                }
                else -> {
                    NessieTabStrip(tab, { tab = it }, listOf("parties", "document", "lines", "files")
                        .map { NessieTab(it, session.draftText(it)) })
                    if (tab == "files" && !buffer.content.raw.isNull("billTo")) {
                        DraftFiles(workspace, buffer, ::update, editing.accepted, editable, valid)
                    } else DraftFields(session, buffer, ::update, tab, editable, valid, { slot ->
                        editing.store(workspace, valid, buffer) { editing.picking = slot }
                    }, issues)
                    val accepted = editing.accepted
                    if (buffer.revision > 0 && !editing.pending && !editing.changed && !editing.busy &&
                        editing.state != "conflict" && workspace.books.ledger != null && accepted != null) {
                        key(buffer.revision) {
                            CommercialDoorway(CommercialSource(session, workspace.sessionId, workspace.books, accepted, false),
                                valid, refresh)
                        }
                    }
                    val preview = accepted?.optJSONObject("preview")
                    if (tab == "lines" && preview != null) NessieSection(title = session.draftText("acceptedPreview")) {
                        NessieNotice(session.draftText("previewHint"))
                        for (key in listOf("netAmount", "taxAmount", "grossAmount")) {
                            NessieValueRow(session.draftText(key), financeAmount(preview, session.copy.locale, preview.text(key)))
                        }
                    }
                }
            }
        }
    }
    NessiePageMargin {
        NessieButton(session.draftText("backToDrafts"), {
            if (valid()) session.open(workspace.books.entities.path(DRAFT_ROOT))
        }, enabled = !editing.busy)
    }
}

@Composable
private fun DraftControls(
    workspace: DraftWorkspace, editing: DraftEditing, permitted: Boolean, issues: Map<String, String>,
    valid: () -> Boolean, refresh: () -> Unit, perform: (DraftOperation) -> Unit, tab: (String) -> Unit,
) {
    val session = workspace.session
    val buffer = editing.buffer
    val state = editing.state
    val status = when {
        editing.busy -> "saving"
        state.isNotEmpty() -> state
        editing.pending -> "unknown"
        !editing.changed -> "saved"
        buffer.content.raw.isNull("billTo") || issues.isEmpty() -> "local"
        else -> "invalid"
    }
    NessieSection {
        NessieNotice(session.draftText(if (permitted) "intro" else "readOnlyIntro"))
        if (!permitted) NessieNotice(session.draftText("viewOnly"))
        NessieNotice(session.draftText("states." + status), tone = if (status == "saved") NessieTone.Success else NessieTone.Neutral)
        val accepted = editing.accepted
        if (!editing.busy) when {
            state == "storage" -> NessieButton(session.draftText("retryStorage"), {
                editing.store(workspace, valid, buffer) {
                    editing.state = ""
                    editing.compare(accepted)
                    if (editing.pending) perform(DraftOperation.Check)
                }
            })
            editing.pending && state != "conflict" -> {
                NessieButton(session.draftText("check"), { perform(DraftOperation.Check) })
                if (state == "retry") {
                    val right = if (buffer.attempt?.isNull("content") == true) "revoke"
                        else if (buffer.revision == 0L) "create" else "edit"
                    if (workspace.actions.optBoolean(right)) {
                        NessieButton(session.draftText("retryExact"), { perform(DraftOperation.Retry) })
                    } else NessieNotice(session.draftText("states.writeDenied"))
                }
            }
            state == "conflict" && accepted != null && accepted.getLong("revision") > buffer.revision -> {
                val name = accepted.draftAt("content.billTo.commercial.legalName").text("value")
                NessieValueRow(session.draftText("currentSaved"), name.ifEmpty { session.draftText("unnamed") })
                accepted.optJSONObject("preview")?.let {
                    NessieValueRow(session.draftText("grossAmount"),
                        financeAmount(it, session.copy.locale, it.text("grossAmount")))
                }
                NessieNotice(session.draftText("mergeHint"))
                NessieButton(session.draftText("continueCurrent"), {
                    val next = buffer.useCurrent(accepted)
                    if (next.previous.size > 100) editing.state = "storage"
                    else editing.store(workspace, valid, next) { editing.buffer = next; editing.state = "" }
                })
            }
            state.isNotEmpty() && state != "invalid" -> NessieButton(session.draftText("retry"), refresh)
        }
        val first = issues.keys.firstOrNull()
        if (permitted && first != null && !buffer.content.raw.isNull("billTo")) {
            NessieButton(session.draftText("firstError"), {
                tab(when {
                    first.startsWith("lines.") -> "lines"
                    first in DraftContent.document || first.startsWith("issuerIntent.") -> "document"
                    else -> "parties"
                })
            })
        }
        if (!editing.pending && buffer.revision > 0 && workspace.actions.optBoolean("revoke") &&
            state != "conflict" && !editing.deleting) {
            NessieButton(session.draftText("delete"), { editing.deleting = true }, destructive = true, enabled = !editing.busy)
        }
    }
}

@Composable
private fun DraftPrevious(session: PageSession, content: JSONObject) {
    val fields = DraftContent.document.toMutableList()
    fields += listOf("deliveryContact.name", "deliveryContact.email", "deliveryContact.phone")
    for (owner in DraftContent.addresses) {
        fields += DraftContent.commercial.map { "$owner.$it" }
        fields += DraftContent.address.map { "$owner.address.$it" }
    }
    for (path in fields) DraftPreviousValue(session, content, path)
    for (index in content.rows("lines").indices) {
        NessieNotice(session.draftText("line", "number" to index + 1))
        for (field in DraftContent.lineFields) DraftPreviousValue(session, content, "lines.$index.$field")
        val tax = content.draftAt("lines.$index.tax").obj("value")
        val mode = tax.text("mode")
        if (mode.isNotEmpty()) NessieValueRow(session.draftText("fields.tax"), session.draftText("tax.$mode"))
        for ((item, component) in tax.rows("components").withIndex()) {
            val rate = component.text("ratePercent")
            if (rate.isNotEmpty()) NessieValueRow(session.draftText("fields.rate", "number" to item + 1), rate)
        }
    }
}

@Composable
private fun DraftPreviousValue(session: PageSession, content: JSONObject, path: String) {
    val name = when (val last = path.substringAfterLast('.')) { "0" -> "line1"; "1" -> "line2"; else -> last }
    val value = content.draftAt(path).text("value")
    if (value.isNotEmpty()) NessieValueRow(session.draftText("fields." + name), value)
}
