package works.nessie.chat

import org.json.JSONArray
import org.json.JSONObject

/** A ticket's own documents and its links to documents kept elsewhere. See `api/src/routes/knowledge-tasks.ts`. */
internal object DocsTicketApi {
    fun path(taskId: String) = "/api/v1/knowledge/tasks/${segment(taskId)}"

    /** [kind] is `document` or `spreadsheet`. */
    suspend fun create(session: PageSession, taskId: String, title: String, kind: String): DocsPage {
        val body = JSONObject().put("title", title).put("kind", kind)
        return DocsPage.of(session.post(path(taskId) + "/pages", body)) ?: throw PageFailure(DocsApi.pageMissing)
    }

    suspend fun upload(session: PageSession, taskId: String, file: DocsPickedFile) {
        session.upload(file.uri.toString(), file.name, file.mime, path(taskId) + "/files")
    }

    /** Links a document. Returns where a copy would go when this board's people cannot read the original. */
    suspend fun link(session: PageSession, taskId: String, pageId: String): JSONObject? {
        val result = session.post(path(taskId) + "/links", JSONObject().put("pageId", pageId))
        return if (result.text("status") == "copy_required") result.obj("destination") else null
    }

    suspend fun unlink(session: PageSession, taskId: String, pageId: String) {
        session.exchange(path(taskId) + "/links/" + segment(pageId), "DELETE")
    }

    /** Copies a document into the ticket's project. Returns the job to follow when the server queued one. */
    suspend fun copy(session: PageSession, pageId: String, destination: JSONObject): String? {
        val target = JSONObject()
            .put("spaceId", destination.text("spaceId"))
            .put("taskId", destination.text("taskId"))
            .put("parentPageId", destination.text("parentPageId").ifEmpty { null } ?: JSONObject.NULL)
        val body = JSONObject().put("operation", "copy").put("pageIds", JSONArray(listOf(pageId)))
            .put("target", target).put("acknowledged", true)
        val result = session.post("/api/v1/knowledge/transfers", body)
        return if (result.text("status") == "queued") result.text("transferId") else null
    }
}
