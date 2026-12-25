package works.nessie.chat

import kotlinx.coroutines.CancellationException
import org.json.JSONObject

/** The names behind the ids on comments, versions and changes. A directory that cannot be read leaves them unnamed. */
internal class DocsNames(
    private val people: Map<String, String> = emptyMap(), private val agents: Map<String, String> = emptyMap(),
) {
    fun name(session: PageSession, kind: String, id: String): String =
        if (kind == "agent") agents[id] ?: session.docs("comments.agent")
        else people[id] ?: session.docs("activity.someone")

    /** The author of one change in a page's history. */
    fun actor(session: PageSession, actor: JSONObject): String = when (actor.text("kind")) {
        "user" -> name(session, "user", actor.text("userId"))
        "agent" -> name(session, "agent", actor.text("agentId"))
        "delegated" -> actor.obj("owner").text("name").ifEmpty { session.docs("activity.someone") }
        "source" -> session.docs("activity.source")
        "system" -> session.docs("activity.system")
        else -> session.docs("activity.someone")
    }

    companion object {
        private fun label(value: JSONObject) =
            listOf("displayName", "name", "label", "title").map { value.text(it) }.firstOrNull { it.isNotEmpty() }

        private suspend fun directory(session: PageSession, path: String): Map<String, String> = try {
            session.projRows(path).mapNotNull { row -> label(row)?.let { row.id to it } }.toMap()
        } catch (error: CancellationException) {
            throw error
        } catch (_: PageFailure) {
            emptyMap()
        }

        suspend fun load(session: PageSession): DocsNames =
            DocsNames(directory(session, "/api/v1/identity/users"), directory(session, "/api/v1/agents"))
    }
}

private fun annotationPath(id: String) = "/api/v1/knowledge/annotations/${segment(id)}"

private fun historyPath(pageId: String) = "/api/v1/knowledge/pages/${segment(pageId)}"

internal suspend fun DocsApi.annotations(session: PageSession, pageId: String): List<JSONObject> =
    session.projRows(historyPath(pageId) + "/annotations")

/** The notes made on passages, without the comments on the page as a whole. */
internal suspend fun DocsApi.notes(session: PageSession, pageId: String): List<JSONObject> =
    session.projRows(historyPath(pageId) + "/annotations?kind=note")

internal suspend fun DocsApi.addNote(
    session: PageSession, pageId: String, anchor: DocsAnchor, versionId: String?, body: String,
) {
    val place = JSONObject().put("quote", anchor.quote).put("prefix", anchor.prefix).put("suffix", anchor.suffix)
        .put("startOffset", anchor.startOffset)
    val note = JSONObject().put("anchor", place).put("body", body)
    if (versionId != null) note.put("anchorVersionId", versionId)
    session.exchange(historyPath(pageId) + "/notes", "POST", note)
}

/** Whether the project a page belongs to was put away. Its comments are then only read. */
internal suspend fun DocsApi.isArchived(session: PageSession, page: DocsPage): Boolean {
    val project = page.value.text("projectId")
    if (project.isEmpty()) return false
    return try {
        session.projRows("/api/v1/tasks/projects").any { it.id == project && it.text("archivedAt").isNotEmpty() }
    } catch (error: CancellationException) {
        throw error
    } catch (_: PageFailure) {
        false
    }
}

internal suspend fun DocsApi.comment(session: PageSession, pageId: String, body: String) {
    session.exchange(historyPath(pageId) + "/comments", "POST", JSONObject().put("body", body))
}

internal suspend fun DocsApi.reply(session: PageSession, id: String, body: String) {
    session.exchange(annotationPath(id) + "/replies", "POST", JSONObject().put("body", body))
}

internal suspend fun DocsApi.editComment(session: PageSession, id: String, body: String) {
    session.exchange(annotationPath(id), "PATCH", JSONObject().put("body", body))
}

internal suspend fun DocsApi.deleteComment(session: PageSession, id: String) {
    session.exchange(annotationPath(id), "DELETE")
}

internal suspend fun DocsApi.react(session: PageSession, id: String, emoji: String) {
    session.exchange(annotationPath(id) + "/reactions", "POST", JSONObject().put("emoji", emoji))
}

internal suspend fun DocsApi.setResolved(session: PageSession, id: String, resolved: Boolean) {
    session.exchange(annotationPath(id) + if (resolved) "/resolve" else "/reopen", "POST", JSONObject())
}

internal suspend fun DocsApi.versions(session: PageSession, pageId: String): List<DocsVersion> =
    session.projRows(historyPath(pageId) + "/versions").mapNotNull { DocsVersion.of(it) }
        .sortedByDescending { it.number }

/** An older version comes back as a new one, so nothing written since is lost. */
internal suspend fun DocsApi.version(session: PageSession, pageId: String, pin: DocsPin): DocsVersion {
    val query = if (pin.draftRevision.isEmpty()) "" else "?draftRevision=" + segment(pin.draftRevision)
    val path = historyPath(pageId) + "/versions/" + segment(pin.versionId) + query
    return DocsVersion.of(session.projObj(path)) ?: throw PageFailure(pageMissing)
}

internal suspend fun DocsApi.restore(session: PageSession, pageId: String, versionId: String) {
    session.exchange(historyPath(pageId) + "/versions/${segment(versionId)}/restore", "POST", JSONObject())
}

internal suspend fun DocsApi.activity(session: PageSession, pageId: String, before: String): JSONObject {
    val query = if (before.isEmpty()) "" else "?before=" + segment(before)
    return session.projObj(historyPath(pageId) + "/activity" + query)
}
