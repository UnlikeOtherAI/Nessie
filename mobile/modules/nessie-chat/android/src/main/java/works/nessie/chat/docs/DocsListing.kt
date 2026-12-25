package works.nessie.chat

import org.json.JSONObject
import works.nessie.ui.NessieIconName

/** What a space holds, as the tree reads it. */
internal class DocsListing(
    val spaceId: String, val name: String, val pages: List<DocsPage>,
    /** Whether this person may add to the space. */
    val writable: Boolean,
    /** Whether this person may decide who the space is for. */
    val manageable: Boolean,
    /** The project the space belongs to, if it is a project's. */
    val projectId: String = "",
    /** The project a table made from here starts in; empty makes it the team's. */
    val tableProjectId: String = "",
) {
    /** The pages directly in a folder; null is the top, which also takes a page whose folder is not listed. */
    fun children(folderId: String?): List<DocsPage> {
        val known = pages.mapTo(mutableSetOf()) { it.id }
        return pages.filter { page ->
            if (folderId != null) page.parentId == folderId else page.parentId.isEmpty() || page.parentId !in known
        }.sortedWith(compareBy<DocsPage> { !it.isFolder }.thenBy(String.CASE_INSENSITIVE_ORDER) { it.title })
    }

    /** The ids from the top of the space down to a page, as an `items/…` address writes them. */
    fun chain(page: DocsPage?): List<String> {
        if (page == null) return emptyList()
        val chain = mutableListOf(page.id)
        var parent = page.parentId
        while (parent.isNotEmpty() && parent !in chain) {
            val above = pages.firstOrNull { it.id == parent } ?: break
            chain.add(0, parent)
            parent = above.parentId
        }
        return chain
    }
}

internal val DocsPage.icon: NessieIconName
    get() = when (kind) {
        "folder" -> NessieIconName.Folder
        "file" -> NessieIconName.Paperclip
        "spreadsheet" -> NessieIconName.FileSpreadsheet
        "package" -> NessieIconName.Shapes
        else -> NessieIconName.FileText
    }

internal suspend fun DocsApi.spaceId(session: PageSession, owner: DocsOwner): String = when (owner) {
    is DocsOwner.Space -> owner.spaceId
    is DocsOwner.ProjectSpace -> owner.spaceId
    is DocsOwner.Project ->
        session.post("/api/v1/knowledge/projects/${segment(owner.id)}/documents", JSONObject()).id
    is DocsOwner.Agent -> session.get("/api/v1/knowledge/root").rows("agentHomes")
        .firstOrNull { it.text("ownerAgentId") == owner.id }?.text("spaceId")
        ?: throw PageFailure("HTTP_404")
}

/**
 * The pages under an owner. A folder shared on its own lives in a space its reader cannot open,
 * so the refusal is answered by asking for that folder's subtree alone.
 */
internal suspend fun DocsApi.listing(session: PageSession, owner: DocsOwner, folder: DocsPage?): DocsListing {
    val id = folder?.spaceId ?: spaceId(session, owner)
    val path = "/api/v1/knowledge/spaces/${segment(id)}"
    var summaries = "$path/page-summaries"
    var name = ""
    var projectId = ""
    var tableProjectId = ""
    try {
        val space = session.get(path)
        name = space.text("name")
        projectId = space.text("projectId")
        // Every space names a project, so only a project's own folder or one the whole project reads counts.
        val shared = space.obj("metadata").optBoolean("projectDocuments") || space.text("visibility") == "project"
        if (shared) tableProjectId = projectId
    } catch (error: PageFailure) {
        if (folder == null || error.code !in setOf("HTTP_403", "HTTP_404")) throw error
        summaries += "?rootPageId=" + segment(folder.id)
    }
    val pages = session.projRows(summaries).mapNotNull { DocsPage.of(it) }
    val rights = rights(session, id)
    val writable = rights.optBoolean("canWrite")
    val manageable = rights.optBoolean("canManageAccess")
    return DocsListing(id, name, pages, writable, manageable, projectId, tableProjectId)
}

/** A space a person may not even see in the directory is one they may not add to. */
internal suspend fun DocsApi.canWrite(session: PageSession, spaceId: String): Boolean =
    rights(session, spaceId).optBoolean("canWrite")

private suspend fun rights(session: PageSession, spaceId: String): JSONObject = try {
    session.get("/api/v1/knowledge/directory/spaces/${segment(spaceId)}").obj("root")
} catch (error: PageFailure) {
    if (error.code !in setOf("HTTP_403", "HTTP_404")) throw error
    JSONObject()
}

/** A new document or folder. It starts empty unless a body comes with it. */
internal suspend fun DocsApi.createPage(
    session: PageSession, spaceId: String, parentId: String?, kind: String, title: String, written: String? = null,
): DocsPage {
    // A spreadsheet has its own route, which makes the workbook behind the page.
    val sheet = kind == "spreadsheet"
    val body = JSONObject().put("title", title)
    if (!sheet) body.put("kind", kind)
    if (parentId != null) body.put("parentPageId", parentId)
    if (written != null) body.put("body", written)
    val route = if (sheet) "spreadsheets" else "pages"
    val created = session.post("/api/v1/knowledge/spaces/${segment(spaceId)}/$route", body)
    return DocsPage.of(created) ?: throw PageFailure(pageMissing)
}
