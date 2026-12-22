package works.nessie.chat

import android.content.Context
import kotlinx.coroutines.CancellationException
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID

internal data class DraftBuffer(
    val content: DraftContent = DraftContent(), val revision: Long = 0L, val suggestion: JSONObject? = null,
    val attempt: JSONObject? = null, val previous: List<JSONObject> = emptyList(),
) {
    fun encode(id: String) = JSONObject().put("id", id).put("revision", revision).put("content", content.raw)
        .put("suggestion", suggestion).put("attempt", attempt).put("previous", JSONArray(previous)).toString().toByteArray()

    fun request(id: String, delete: Boolean): JSONObject {
        val body = JSONObject().put("contractVersion", 1).put("draftId", id)
            .put("key", UUID.randomUUID().toString()).put("expectedRevision", revision)
        if (!delete) body.put("content", content.normalized())
        return body
    }

    fun useCurrent(record: JSONObject): DraftBuffer {
        val history = if (content.raw.financeSame(previous.lastOrNull())) previous else previous + content.raw
        return DraftBuffer(DraftContent(record.obj("content")), record.getLong("revision"), previous = history)
    }
}

internal class DraftStateError(val state: String) : Exception()

internal fun draftFailure(error: Exception): String = when (error) {
    is CancellationException -> throw error
    is DraftStateError -> error.state
    is PageFailure -> when {
        error.detail?.text("code") == "FINANCE_DRAFT_REVISION_CONFLICT" -> "conflict"
        error.detail?.text("code") == "FINANCE_DRAFT_KEY_CONFLICT" -> "keyConflict"
        !error.details?.text("state").isNullOrEmpty() -> "clientUnavailable"
        error.code in setOf("HTTP_401", "HTTP_403") -> "denied"
        error.code == "HTTP_404" -> "notFound"
        error.code == "HTTP_410" -> "gone"
        error.code in setOf("HTTP_400", "HTTP_422") -> "invalid"
        else -> "unavailable"
    }
    else -> "unavailable"
}

internal class DraftWorkspace(
    context: Context, val session: PageSession, val sessionId: String, val books: FinanceBooks, val id: String,
) {
    private val key = (books.entities.id ?: "default") + ":" + id
    private val store = FinanceDeviceStore(context, session.route, sessionId, key)
    val path = books.entities.path("$FINANCE_API/drafts/$id")
    val actions = books.drafts?.obj("actions") ?: JSONObject()

    suspend fun read(): JSONObject {
        val value = session.get(path)
        require(session.active() && valid(value.obj("content")) && value.id == id && value.getLong("revision") > 0 &&
            selected(value) && value.isNull("deletedAt") && !value.obj("content").isNull("billTo"))
        return value
    }

    private fun selected(value: JSONObject) = value.text("teamId") == session.route.team &&
        value.text("organizationId") == session.route.organization

    private fun validReference(value: JSONObject) = selected(value) && value.text("provider") == "deepcrm" &&
        financeId(value.text("authorityBindingId")) && CustomerLink.valid(value.text("nativeObjectId")) &&
        CustomerLink.valid(value.text("nativeRecordId"))

    private fun valid(value: JSONObject) = value.optInt("schemaVersion") == 1 &&
        value.optJSONArray("lines") != null && value.optJSONArray("evidence") != null &&
        DraftContent.slots.all {
            value.isNull(it) || (value.obj(it).text("role") in listOf("person", "business") &&
                validReference(value.obj(it).obj("reference")))
        }

    suspend fun restore(): DraftBuffer? {
        val data = store.read() ?: return null
        val value = JSONObject(String(data, Charsets.UTF_8))
        val revision = value.getLong("revision")
        val suggestion = value.optJSONObject("suggestion")
        val attempt = value.optJSONObject("attempt")
        require(value.id == id && revision >= 0 && valid(value.obj("content")) && value.rows("previous").all(::valid) &&
            (suggestion == null || validReference(suggestion)) &&
            (attempt == null || (attempt.text("draftId") == id && attempt.getLong("expectedRevision") == revision &&
                financeId(attempt.text("key")) &&
                (if (attempt.isNull("content")) revision > 0 else valid(attempt.obj("content"))))))
        return DraftBuffer(DraftContent(value.obj("content")), revision, suggestion, attempt, value.rows("previous"))
    }

    suspend fun persist(value: DraftBuffer?) {
        if (sessionId.isBlank() || !session.active()) throw DraftStateError("storage")
        try {
            val bytes = value?.encode(id)
            store.write(bytes)
            check(store.read().contentEquals(bytes))
        } catch (cancelled: CancellationException) { throw cancelled }
        catch (_: Exception) { throw DraftStateError("storage") }
    }

    suspend fun perform(draft: DraftBuffer, checkOnly: Boolean, current: () -> Boolean): JSONObject? {
        val body = requireNotNull(draft.attempt)
        val key = body.text("key")
        val delete = body.isNull("content")
        val right = if (delete) "revoke" else if (draft.revision == 0L) "create" else "edit"
        val action = if (delete) "delete" else if (draft.revision == 0L) "create" else "save"
        require(current() && body.text("draftId") == id && financeId(key))
        val recovered = session.get(books.entities.path("$FINANCE_API/drafts/receipts/$key"))
        require(current() && recovered.has("receipt"))
        val receipt = if (recovered.isNull("receipt")) {
            if (checkOnly) throw DraftStateError("retry")
            if (!actions.optBoolean(right)) throw DraftStateError("writeDenied")
            val reply = session.exchange(path, if (delete) "DELETE" else "PUT", body)
            reply.getJSONObject("data").getJSONObject("receipt")
        } else recovered.getJSONObject("receipt")
        if (!current() || receipt.text("key") != key || receipt.text("draftId") != id ||
            receipt.text("action") != action || receipt.text("outcome") != "committed" ||
            receipt.getLong("revision") != draft.revision + 1) throw DraftStateError("keyConflict")
        return if (delete) null else read()
    }
}

internal data class DraftSnapshot(
    val workspace: DraftWorkspace, val record: JSONObject? = null, val initial: DraftBuffer = DraftBuffer(), val state: String = "",
)

internal suspend fun PageSession.draftSnapshot(context: Context, sessionId: String, id: String): DraftSnapshot {
    val books = financeBooks()
    val workspace = DraftWorkspace(context, this, sessionId, books, id)
    if (books.drafts == null) return DraftSnapshot(workspace, state = if (books.failed) "unavailable" else "denied")
    val local = try { workspace.restore() } catch (cancelled: CancellationException) { throw cancelled }
        catch (_: Exception) { return DraftSnapshot(workspace, state = "storage") }
    return try {
        val record = workspace.read()
        val saved = DraftBuffer(DraftContent(record.obj("content")), record.getLong("revision"))
        DraftSnapshot(workspace, record, local ?: saved)
    } catch (error: Exception) {
        val state = draftFailure(error)
        if (local != null && ((state == "notFound" && local.revision == 0L && workspace.actions.optBoolean("create")) ||
                (local.attempt != null && state in setOf("notFound", "gone")))) DraftSnapshot(workspace, initial = local)
        else DraftSnapshot(workspace, state = state)
    }
}
