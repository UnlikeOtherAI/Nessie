package works.nessie.chat

import android.net.Uri
import org.json.JSONObject

/** A person of the working team. */
internal data class DocsPerson(val id: String, val name: String)

private fun sharingPath(pageId: String) = "/api/v1/knowledge/pages/${segment(pageId)}"

private fun spacePath(spaceId: String) = "/api/v1/knowledge/spaces/${segment(spaceId)}"

/** An API path with its query. Empty values are left out. */
internal fun docsQuery(path: String, vararg values: Pair<String, String>): String =
    Uri.parse(path).buildUpon().apply {
        for ((key, value) in values) if (value.isNotEmpty()) appendQueryParameter(key, value)
    }.build().toString()

internal suspend fun DocsApi.info(session: PageSession, pageId: String): JSONObject =
    session.get("${sharingPath(pageId)}/info")

internal suspend fun DocsApi.spaceInfo(session: PageSession, spaceId: String): JSONObject =
    session.get("/api/v1/knowledge/spaces/${segment(spaceId)}/info")

/** The whole roster: a picker that shows only its first page cannot name everyone. */
internal suspend fun DocsApi.teamPeople(session: PageSession): List<DocsPerson> {
    val people = mutableListOf<DocsPerson>()
    val cursors = mutableSetOf<String>()
    var cursor = ""
    do {
        val path = docsQuery("/api/v1/identity/team/members", "limit" to "100", "cursor" to cursor)
        val response = session.page(path)
        for (member in response.obj("data").rows("items")) {
            val id = member.text("userId")
            if (id.isEmpty()) continue
            people += DocsPerson(id, member.text("displayName").ifEmpty { member.text("email") })
        }
        val meta = response.obj("meta")
        cursor = if (meta.optBoolean("hasMore")) meta.text("nextCursor") else ""
    } while (cursor.isNotEmpty() && cursors.add(cursor))
    return people
}

internal suspend fun DocsApi.shares(session: PageSession, pageId: String): List<JSONObject> =
    session.projRows("${sharingPath(pageId)}/shares")

internal suspend fun DocsApi.share(session: PageSession, pageId: String, userId: String, access: String) {
    val body = JSONObject().put("granteeUserId", userId).put("access", access)
    session.exchange("${sharingPath(pageId)}/shares", "POST", body)
}

internal suspend fun DocsApi.setShare(session: PageSession, pageId: String, userId: String, access: String) {
    val path = "${sharingPath(pageId)}/shares/${segment(userId)}"
    session.exchange(path, "PATCH", JSONObject().put("access", access))
}

internal suspend fun DocsApi.unshare(session: PageSession, pageId: String, userId: String) {
    session.exchange("${sharingPath(pageId)}/shares/${segment(userId)}", "DELETE")
}

internal suspend fun DocsApi.publicLink(session: PageSession, pageId: String): JSONObject =
    session.get("${sharingPath(pageId)}/public-link")

/** With no policy the link opens for anyone who has it. */
internal suspend fun DocsApi.createPublicLink(session: PageSession, pageId: String, policy: JSONObject?) {
    session.exchange("${sharingPath(pageId)}/public-link", "POST", policy)
}

internal suspend fun DocsApi.stopPublicLink(session: PageSession, pageId: String) {
    session.exchange("${sharingPath(pageId)}/public-link", "DELETE")
}

internal suspend fun DocsApi.emailPublicLink(
    session: PageSession, pageId: String, email: String, createdAt: String,
) {
    val body = JSONObject().put("email", email).put("createdAt", createdAt)
    session.exchange("${sharingPath(pageId)}/public-link/email", "POST", body)
}

internal suspend fun DocsApi.space(session: PageSession, spaceId: String): JSONObject =
    session.get(spacePath(spaceId))

internal suspend fun DocsApi.updateSpace(session: PageSession, spaceId: String, changes: JSONObject) {
    session.exchange(spacePath(spaceId), "PATCH", changes)
}

internal suspend fun DocsApi.deleteSpace(session: PageSession, spaceId: String) {
    session.exchange(spacePath(spaceId), "DELETE")
}

internal suspend fun DocsApi.storage(session: PageSession, scope: String, spaceId: String = ""): JSONObject =
    session.get(docsQuery("/api/v1/knowledge/storage-usage", "scopeType" to scope, "scopeId" to spaceId))

/**
 * A link that opens the page for whoever already has access to it. The shared address names no team, so where
 * the team has its own address the link uses that one, as the web's does when copied there.
 */
internal suspend fun DocsApi.internalLink(session: PageSession, page: DocsPage): String {
    val team = session.get("/api/auth/me").rows("uoaTeams")
        .firstOrNull { it.optBoolean("active") }?.text("teamId").orEmpty()
    val address = if (team.isEmpty()) "" else {
        session.get(docsQuery("/api/hosts/address", "teamId" to team, "shape" to "path")).text("url")
    }
    return Uri.parse(address.ifEmpty { session.route.adminOrigin }).buildUpon()
        .appendEncodedPath("knowledge-base/spaces/${segment(page.spaceId)}")
        .appendQueryParameter(if (page.isFolder) "folder" else "pageId", page.id)
        .build().toString()
}
