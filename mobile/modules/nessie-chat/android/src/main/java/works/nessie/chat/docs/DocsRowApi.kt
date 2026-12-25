package works.nessie.chat

import kotlinx.coroutines.CancellationException
import org.json.JSONArray
import org.json.JSONObject

/** A root folder something can be moved or copied into. */
internal class DocsDestinationSpace private constructor(value: JSONObject, listed: Role) {
    enum class Role { Personal, Project, Agent, Shared }

    val id = value.text("spaceId")
    val name = value.text("name")
    val role = if (value.text("ownerAgentId").isEmpty()) listed else Role.Agent
    private val visibility = value.text("visibility")
    private val projectName = value.text("projectName")

    /** Who will be able to read what lands here: said before a person confirms. */
    fun audience(session: PageSession, count: Int): String {
        val subject = "subject" to session.docs(if (count == 1) "move.it" else "move.them")
        val named = "name" to name
        return when {
            role == Role.Agent -> session.docs("move.audienceAgent", named, subject)
            role == Role.Personal -> session.docs("move.audiencePersonal", subject)
            role == Role.Project || visibility == "project" ->
                session.docs("move.audienceProject", "name" to projectName.ifEmpty { name }, subject)
            visibility == "organization" -> session.docs("move.audienceOrg", subject)
            else -> session.docs("move.audienceShared", named, subject)
        }
    }

    companion object {
        /** Null for a space this person cannot add to. */
        fun of(value: JSONObject?, role: Role): DocsDestinationSpace? = value
            ?.takeIf { it.text("spaceId").isNotEmpty() && it.optBoolean("canWrite") }
            ?.let { DocsDestinationSpace(it, role) }
    }
}

/** A transfer the server took on as a job. */
internal class DocsTransferState(val status: String, val done: Int, val total: Int)

private fun pagePath(id: String) = "/api/v1/knowledge/pages/${segment(id)}"

/** The server archives the row and removes its stored files. Nothing brings it back. */
internal suspend fun DocsApi.delete(session: PageSession, pageId: String) {
    session.exchange(pagePath(pageId), "DELETE")
}

/** How many items a folder holds, hidden ones included; null when it cannot be said. */
internal suspend fun DocsApi.folderCount(session: PageSession, folderId: String): Int? = try {
    val info = session.projObj(pagePath(folderId) + "/info")
    val counts = info.optJSONObject("counts")
    if (counts == null || info.optBoolean("truncated")) {
        null
    } else {
        counts.keys().asSequence().sumOf { counts.optInt(it) }
    }
} catch (error: CancellationException) {
    throw error
} catch (_: PageFailure) {
    // A folder of unknown size is asked about as a full one.
    null
}

internal suspend fun DocsApi.destinations(session: PageSession): List<DocsDestinationSpace> {
    val root = session.projObj("/api/v1/knowledge/root")
    val personal = DocsDestinationSpace.of(root.optJSONObject("myDocuments"), DocsDestinationSpace.Role.Personal)
    val projects = root.rows("projects").mapNotNull {
        DocsDestinationSpace.of(it.optJSONObject("space"), DocsDestinationSpace.Role.Project)
    }
    val agents = root.rows("agentHomes").mapNotNull {
        DocsDestinationSpace.of(it, DocsDestinationSpace.Role.Agent)
    }
    val shared = root.rows("shared").mapNotNull { DocsDestinationSpace.of(it, DocsDestinationSpace.Role.Shared) }
    return listOfNotNull(personal) + projects + agents + shared
}

internal suspend fun DocsApi.pages(session: PageSession, spaceId: String): List<DocsPage> =
    session.projRows("/api/v1/knowledge/spaces/${segment(spaceId)}/page-summaries").mapNotNull { DocsPage.of(it) }

/** A move inside one space, refused when the page changed since it was listed. */
internal suspend fun DocsApi.move(session: PageSession, page: DocsPage, parentId: String) {
    val body = JSONObject().put("parentPageId", parentId.ifEmpty { null } ?: JSONObject.NULL)
    session.fenced(pagePath(page.id) + "/move", "POST", body, page.revision)
}

/** A move or a copy into another space. Returns the job to follow when the server queued one. */
internal suspend fun DocsApi.transfer(
    session: PageSession, operation: String, pageIds: List<String>, spaceId: String, parentId: String,
): String? {
    val target = JSONObject().put("spaceId", spaceId)
        .put("parentPageId", parentId.ifEmpty { null } ?: JSONObject.NULL)
    val body = JSONObject().put("operation", operation).put("pageIds", JSONArray(pageIds))
        .put("target", target).put("acknowledged", true)
    val result = session.post("/api/v1/knowledge/transfers", body)
    return if (result.text("status") == "queued") result.text("transferId") else null
}

internal suspend fun DocsApi.transferState(session: PageSession, id: String): DocsTransferState {
    val found = session.get("/api/v1/knowledge/transfers/${segment(id)}")
    return DocsTransferState(found.text("status"), found.optInt("done"), found.optInt("total"))
}

private val moveRefusals = mapOf(
    "KNOWLEDGE_PAGE_NOT_FOUND" to "notFound", "KNOWLEDGE_MUTATION_CONFLICT" to "busy",
    "TRANSFER_INTO_SELF" to "intoSelf", "TRANSFER_AGENT_CORE_DOCUMENT" to "agentCore",
    "TRANSFER_TASK_BOUND" to "taskBound", "TRANSFER_COPY_SPREADSHEET" to "spreadsheetCopy",
    "TRANSFER_WIDENS_BASIS" to "widerAudience", "STORAGE_QUOTA_EXCEEDED" to "quota",
    "TRANSFER_MIXED_SOURCES" to "mixed",
)

/** The sentence for a refused move, by the server's code. */
internal fun moveRefusal(session: PageSession, error: Exception): String {
    val code = (error as? PageFailure)?.detail?.opt("code") as? String
    return session.docs("move.refusal." + (moveRefusals[code] ?: "default"))
}
