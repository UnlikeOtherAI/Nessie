package works.nessie.chat

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import org.json.JSONArray
import org.json.JSONObject

private const val TICKET_WRITE = "ticket"

/**
 * One change while the sheet shows it busy. A refusal is said on the sheet's line, and an open ticket
 * is read again, so a refused choice goes back to what the ticket holds.
 */
internal fun TicketStore.change(failure: String, work: suspend () -> Unit) {
    actions.submitRecovering(TICKET_WRITE, { session.ticketFailure(it, failure) }) {
        try {
            work()
            changed()
        } catch (error: Exception) {
            if (error is CancellationException) throw error
            if (!isCreate) reread()
            throw error
        }
    }
}

/** An update, then the ticket read back as it stands. */
private suspend fun TicketStore.patch(body: JSONObject) {
    // The custom fields' values the body carries are no longer only typed once the server has them, nor once it
    // refused them, so a field it will not take cannot hold the sheet open.
    val fields = body.optJSONObject("fieldValues")
    fun settle() {
        if (fields != null) typedFields = typedFields.filterNot { (id, value) -> fields.opt(id) == value }
    }
    try {
        session.exchange(taskPath, "PATCH", body)
        settle()
    } catch (error: PageFailure) {
        if (error.code in setOf("HTTP_400", "HTTP_404", "HTTP_409", "HTTP_422")) settle()
        throw error
    }
    reread()
}

/**
 * Words typed into a custom field: null when they are no value. A new ticket's draft takes them as they are typed;
 * an open ticket's wait for the field to be left, for Save or for the sheet to close.
 */
internal fun TicketStore.typeField(fieldId: String, value: Any?) {
    if (isCreate) return putDraftField(fieldId, value)
    val held = task.optJSONObject("fieldValues")?.opt(fieldId) ?: JSONObject.NULL
    typedFields = if (value == null || value == held) typedFields - fieldId else typedFields + (fieldId to value)
}

private fun TicketStore.putDraftField(fieldId: String, value: Any?) {
    val values = JSONObject(draft.optJSONObject("fieldValues")?.toString() ?: "{}")
    setDraft("fieldValues", values.put(fieldId, value ?: JSONObject.NULL))
}

/**
 * The words of the ticket: its title, its description, its size in points and its custom fields. An open
 * ticket sends each only when it was changed (an empty points field clears it); a new one sends everything at
 * once. The id of the ticket, or of the one made.
 */
internal suspend fun TicketStore.saveText(title: String, detail: String, points: Int?): String? {
    val name = title.trim()
    val description = detail.trim()
    // An emptied title is held: a ticket keeps its own, and none is made without one.
    if (name.isEmpty()) return if (isCreate) null else taskId
    if (!isCreate) {
        val body = JSONObject()
        if (name != task.text("title")) body.put("title", name)
        if (description != task.text("detail")) body.put("detail", description)
        val held = task.opt("storyPoints")?.takeIf { it is Number }?.let { (it as Number).toInt() }
        if (points != held) body.put("storyPoints", points ?: JSONObject.NULL)
        if (typedFields.isNotEmpty()) body.put("fieldValues", JSONObject(typedFields))
        if (body.length() > 0) patch(body)
        return taskId
    }
    val body = JSONObject().put("title", name).put("projectId", projectId).put("priority", held.text("priority"))
    if (description.isNotEmpty()) body.put("detail", description)
    points?.let { body.put("storyPoints", it) }
    held.text("columnId").takeIf(String::isNotEmpty)?.let { body.put("columnId", it) }
    for (key in listOf("purpose", "typeId", "parentTaskId", "iterationId")) {
        held.text(key).takeIf(String::isNotEmpty)?.let { body.put(key, it) }
    }
    held.optJSONArray("attachmentIds")?.takeIf { it.length() > 0 }
        ?.let { body.put("attachmentIds", JSONArray(it.toString())) }
    held.optJSONArray("labelIds")?.takeIf { it.length() > 0 }?.let { body.put("labelIds", JSONArray(it.toString())) }
    when (val who = TicketAssignee.of(held)) {
        TicketAssignee.Nobody -> Unit
        is TicketAssignee.User -> body.put("assigneeUserId", who.id)
        is TicketAssignee.Agent -> body.put("assigneeAgentId", who.id)
    }
    held.text("dueDate").takeIf(String::isNotEmpty)?.let { body.put("dueDate", it) }
    held.optJSONObject("fieldValues")?.let { values ->
        val kept = JSONObject()
        values.keys().forEach { key ->
            val value = values.opt(key)
            // An empty value is no value: it is left off a new ticket.
            if (!value.isNullOrEmpty()) kept.put(key, value)
        }
        if (kept.length() > 0) body.put("fieldValues", kept)
    }
    if (boardId.isNotEmpty()) body.put("boardId", boardId)
    return session.post("/api/v1/tasks", body).id.ifEmpty { null }
}

/** Nothing, or an empty string or array: a field left blank. */
private fun Any?.isNullOrEmpty(): Boolean = this == null || this == JSONObject.NULL || this == "" ||
    (this is JSONArray && this.length() == 0)

internal suspend fun TicketStore.setType(id: String?) {
    if (isCreate) {
        setDraft("typeId", id.orEmpty())
        // An epic is in no epic and no sprint (H3, H8).
        if (types.firstOrNull { it.id == id }?.text("role") == "epic") {
            setDraft("parentTaskId", "")
            setDraft("iterationId", "")
            setDraft("parent", null)
        }
        return
    }
    val body = JSONObject().put("typeId", id ?: JSONObject.NULL)
    // An epic is in no epic (H3): a ticket that becomes one leaves its own.
    if (types.firstOrNull { it.id == id }?.text("role") == "epic" && task.text("parentTaskId").isNotEmpty()) {
        body.put("parentTaskId", JSONObject.NULL)
    }
    patch(body)
    readBoardVocabulary()
}

internal suspend fun TicketStore.setEpic(id: String?, epic: JSONObject? = null) {
    if (isCreate) {
        setDraft("parentTaskId", id.orEmpty())
        return setDraft("parent", epic)
    }
    patch(JSONObject().put("parentTaskId", id ?: JSONObject.NULL))
}

/** Puts another ticket of the board into an epic, or takes it out of one. */
internal suspend fun TicketStore.group(childId: String, epicId: String?) {
    val body = JSONObject().put("parentTaskId", epicId ?: JSONObject.NULL)
    session.exchange("/api/v1/tasks/${segment(childId)}", "PATCH", body)
}

internal suspend fun TicketStore.setPriority(priority: String) {
    if (isCreate) return setDraft("priority", priority)
    if (priority != task.text("priority")) patch(JSONObject().put("priority", priority))
}

/** `day` is "2026-12-24"; null clears the deadline. */
internal suspend fun TicketStore.setDeadline(day: String?) {
    // Held as the instant the wire takes, so the field shows the day that was chosen.
    if (isCreate) return setDraft("dueDate", TicketDay.instant(day.orEmpty()).orEmpty())
    if (deadline != day.orEmpty()) {
        patch(JSONObject().put("dueDate", TicketDay.instant(day.orEmpty()) ?: JSONObject.NULL))
    }
}

/** A ticket's labels are replaced as a whole set; sent only when the members differ. */
internal suspend fun TicketStore.setLabels(ids: List<String>) {
    if (isCreate) return setDraft("labelIds", JSONArray(ids))
    if (task.rows("labels").map { it.id }.sorted() != ids.sorted()) {
        patch(JSONObject().put("labelIds", JSONArray(ids)))
        readBoardVocabulary()
    }
}

/** `null` clears the field. */
internal suspend fun TicketStore.setField(fieldId: String, value: Any?) {
    if (isCreate) return putDraftField(fieldId, value)
    val held = task.optJSONObject("fieldValues")?.opt(fieldId) ?: JSONObject.NULL
    if (held != (value ?: JSONObject.NULL)) {
        patch(JSONObject().put("fieldValues", JSONObject().put(fieldId, value ?: JSONObject.NULL)))
    }
}

/** Assignment goes through its own door, which decides it against the connected board. */
internal suspend fun TicketStore.assign(who: TicketAssignee) {
    if (isCreate) {
        setDraft("assigneeUserId", if (who is TicketAssignee.User) who.id else "")
        return setDraft("assigneeAgentId", if (who is TicketAssignee.Agent) who.id else "")
    }
    patch(
        JSONObject()
            .put("assigneeUserId", (who as? TicketAssignee.User)?.id ?: JSONObject.NULL)
            .put("assigneeAgentId", (who as? TicketAssignee.Agent)?.id ?: JSONObject.NULL),
    )
}

internal suspend fun TicketStore.setSprint(id: String?) {
    if (isCreate) return setDraft("iterationId", id.orEmpty())
    if (task.text("iterationId") != id.orEmpty()) {
        session.exchange("$taskPath/iteration", "POST", JSONObject().put("iterationId", id ?: JSONObject.NULL))
        reread()
    }
}

/** A column on the ticket's board. `position` is the place in that column; null puts it last. */
internal suspend fun TicketStore.move(columnId: String, position: Int? = null) {
    if (isCreate) return setDraft("columnId", columnId)
    val body = JSONObject().put("columnId", columnId)
    position?.let { body.put("position", it) }
    session.exchange("$taskPath/move", "POST", body)
    reread()
    // A move may start or park work a moment after it lands: the work is read again twice.
    later {
        for (pause in longArrayOf(3_000, 7_000)) {
            delay(pause)
            if (session.active()) readWork()
        }
    }
}

/** Archive takes a finished ticket off the board; it stays under Archived. */
internal suspend fun TicketStore.setArchived(archived: Boolean) {
    patch(JSONObject().put("archivedAt", if (archived) wireTime(java.util.Date()) else JSONObject.NULL))
}

/** A cancelled ticket leaves the board and is found under Archived. */
internal suspend fun TicketStore.setStatus(status: String) {
    session.exchange("$taskPath/transition", "POST", JSONObject().put("status", status))
    reread()
}

/** A new label on the ticket's board, in the palette's first colour; its id once it exists. */
internal suspend fun TicketStore.createLabel(name: String): String? {
    val made = session.post("$projectPath/boards/${segment(boardId)}/labels", JSONObject().put("name", name))
    readBoardVocabulary()
    return made.id.ifEmpty { null }
}
