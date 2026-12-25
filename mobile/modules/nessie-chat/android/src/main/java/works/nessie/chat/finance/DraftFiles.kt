package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.*
import java.util.UUID

internal suspend fun PageSession.evidenceMetadata(ticket: String, file: JSONObject): JSONObject {
    val session = this
    val requestId = UUID.randomUUID().toString()
    val source = JSONObject().put("kind", "ticket").put("id", ticket)
    val request = JSONObject().put("requestId", requestId).put("source", source)
        .put("attachmentIds", JSONArray().put(file.id)).put("page", 0).put("pageSize", 25).put("search", "")
    val result = session.post("$FINANCE_API/drafts/evidence/query", request)
    val scope = result.getJSONObject("scope")
    val match = result.rows("files").single()
    require(result.text("requestId") == requestId && result.obj("source").financeSame(source) &&
        scope.text("teamId") == session.route.team && scope.text("organizationId") == session.route.organization &&
        scope.text("actorId") == session.route.user && result.getString("search").isEmpty() &&
        result.getInt("page") == 0 && result.getInt("pageSize") == 25 && result.text("coverage") == "provided_source_files" &&
        match.id == file.id && match.text("filename") == file.text("filename"))
    return match
}

@Composable
internal fun DraftFileReview(
    session: PageSession, actions: PageActions, ticket: String, file: JSONObject,
    current: () -> Boolean, link: suspend (String, JSONObject) -> Unit,
) {
    suspend fun read() = session.evidenceMetadata(ticket, file)
    var previewed by remember { mutableStateOf<JSONObject?>(null) }
    FinanceRead(session, rememberActions(), ::read) { metadata, valid ->
        val path = "$FINANCE_API/drafts/evidence/ticket/$ticket/files/" + file.id
        DraftPreview(session, metadata, path, { valid() && current() }) { previewed = if (it) metadata else null }
        NessieButton(session.finance("evidence.linkFile"), {
            if (current() && valid() && metadata.financeSame(previewed)) {
                actions.submit("link", session.finance("evidence.selectionFailed")) {
                    val fresh = read()
                    require(valid() && current() && fresh.financeSame(metadata))
                    link(ticket, fresh)
                }
            }
        }, variant = NessieButtonVariant.Primary, fullWidth = true,
            enabled = metadata.financeSame(previewed) && actions.busy == null)
    }
}

@Composable
private fun DraftPreview(
    session: PageSession, file: JSONObject, path: String, valid: () -> Boolean, result: (Boolean) -> Unit = {},
) {
    val name = file.text("filename")
    val kind = attachmentPreviewKind(file.text("mime"), name)
    var showing by remember(path, name, kind) { mutableStateOf(false) }
    if (kind == null) NessieNotice(session.finance("evidence.previewRequired"))
    else {
        NessieButton(session.finance("evidence.previewFile"), { if (valid()) showing = true })
        if (showing) ScopedAttachmentPreview(session, name, path, kind, { showing = false },
            onDisplayed = { if (valid()) result(true) }, onFailure = { result(false) })
    }
}

@Composable
internal fun DraftFiles(
    workspace: DraftWorkspace, buffer: DraftBuffer, update: (DraftBuffer) -> Unit, record: JSONObject?,
    editable: Boolean, current: () -> Boolean,
) {
    val session = workspace.session
    val items = buffer.content.raw.rows("evidence")
    val saved = record?.obj("content")?.rows("evidence").orEmpty().map { it.text("attachmentId") }
    var choosing by remember { mutableStateOf(false) }
    var failed by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    NessieSection(title = session.draftText("files")) {
        if (editable && items.size < 20) NessieButton(session.finance("evidence.chooseFile"), {
            scope.launch {
                try {
                    workspace.persist(buffer)
                    failed = false
                    if (current()) choosing = true
                } catch (cancelled: CancellationException) { throw cancelled }
                catch (_: Exception) { failed = true }
            }
        })
        if (failed) NessieNotice(session.draftText("states.storage"), tone = NessieTone.Warning)
        if (items.isEmpty()) NessieNotice(session.draftText("noFiles"))
    }
    if (choosing && editable) NessieSection(title = session.finance("evidence.title")) {
        FinanceEvidencePicker(session, rememberActions(), current, review = true) { _, file ->
            require(current() && items.size < 20 && items.none { it.text("attachmentId") == file.id })
            val link = JSONObject().put("attachmentId", file.id).put("purpose", "supporting")
            update(buffer.copy(content = DraftContent(buffer.content.raw.draftSet("evidence", JSONArray(items + link)))))
            choosing = false
        }
        NessieButton(session.draftText("cancel"), { choosing = false })
    }
    for ((i, item) in items.withIndex()) {
        val id = item.text("attachmentId")
        if (id in saved && financeId(id)) key(id) { LinkedDraftFile(workspace, id, saved.indexOf(id) + 1, current) }
        else NessieNotice(session.draftText("states.local"))
        if (editable) NessiePageMargin {
            NessieButton(session.finance("evidence.removeLink"), { update(buffer.copy(content = buffer.content.remove("evidence", i))) })
        }
    }
}

@Composable
private fun LinkedDraftFile(workspace: DraftWorkspace, id: String, number: Int, current: () -> Boolean) {
    val session = workspace.session
    val entity = workspace.books.entities
    val path = "drafts/" + workspace.id + "/files/" + id
    FinanceRead(session, rememberActions(), {
        val file = session.get(entity.path("$FINANCE_API/$path/metadata"))
        val source = session.get(entity.path("$FINANCE_API/$path/source"))
        require(file.id == id && financeId(source.id))
        Pair(file, source)
    }) { (file, source), valid ->
        val url = entity.path("$FINANCE_API/$path")
        if (source.text("kind") == "ticket") {
            FinanceRead(session, rememberActions(), {
                val task = session.get("/api/v1/tasks/" + source.id)
                require(task.id == source.id && task.text("organizationId") == session.route.organization)
                require(session.financeEvidenceFiles(source.id).second.any { it.id == id })
                task
            }) { task, live ->
                NessieSection(title = session.finance("evidence.source")) {
                    NessieValueRow(session.finance("evidence.chooseTicket"), task.text("title").ifEmpty { task.text("purpose") })
                    FinanceTicketDoorway(session, task) { current() && valid() && live() }
                    DraftPreview(session, file, url, { valid() && current() && live() })
                }
            }
        } else DraftPreview(session, file, url, { valid() && current() })
        FinanceDownload(session, session.draftText("downloadFile", "number" to number),
            file.text("filename"), entity.path(path)) { current() && valid() }
    }
}
