package works.nessie.chat

import java.text.Collator
import java.text.Normalizer
import java.util.UUID
import kotlinx.coroutines.withContext
import org.json.JSONObject

/**
 * A login in the Safe is one secret of the parents' project: the password is its value, and the
 * rest are its own fields (`admin/src/family/safe/safe-model.ts`). No read returns a value.
 */
internal data class FamilySafeLogin(
    val reference: String,
    val purpose: String,
    val userName: String,
    val webAddress: String,
    val note: String,
    val mayManage: Boolean,
) {
    companion object {
        fun of(secret: JSONObject) = FamilySafeLogin(
            reference = secret.text("reference"),
            purpose = secret.text("description").trim()
                .ifEmpty { secret.text("provider") }.ifEmpty { secret.text("name") },
            userName = secret.text("userName"),
            webAddress = secret.text("webAddress"),
            note = secret.text("note"),
            mayManage = secret.opt("viewerMayManage") == true,
        )
    }
}

/** The secret's key: `LOGIN_`, what it is for in capitals and a random tail. A family never sees it. */
internal fun familySafeSecretName(purpose: String): String {
    val stem = Normalizer.normalize(purpose, Normalizer.Form.NFD)
        .replace(Regex("\\p{Mn}+"), "").uppercase(java.util.Locale.ROOT)
        .replace(Regex("[^A-Z0-9]+"), "_").trim('_').take(60)
    val tail = UUID.randomUUID().toString().replace("-", "").take(6).uppercase(java.util.Locale.ROOT)
    return listOf("LOGIN", stem, tail).filter(String::isNotEmpty).joinToString("_")
}

/** A typed address without a scheme is a web address (`normalizeWebAddress`). */
internal fun familySafeAddress(address: String): String {
    val trimmed = address.trim()
    if (trimmed.isEmpty()) return ""
    return if (Regex("^[a-zA-Z][a-zA-Z0-9+.\\-]*:").containsMatchIn(trimmed)) trimmed else "https://$trimmed"
}

/** The link to open, only for an http or https address. */
internal fun familySafeLink(address: String): android.net.Uri? {
    if (address.isEmpty() || address.any(Char::isWhitespace)) return null
    val uri = android.net.Uri.parse(address)
    val scheme = uri.scheme?.lowercase(java.util.Locale.ROOT)
    return uri.takeIf { (scheme == "http" || scheme == "https") && !uri.host.isNullOrEmpty() }
}

internal data class FamilySafePerson(val id: String, val name: String, val parent: Boolean)

internal data class FamilySafeKeeperList(
    val parents: List<FamilySafePerson>,
    /** Grown-ups who are no parents and are not supervised: the only ones a parent may let in. */
    val grownUps: List<FamilySafePerson>,
    val members: Set<String>,
)

internal data class FamilySafeFiles(val spaceId: String, val writable: Boolean, val pages: List<DocsPage>)

/** A null project: this person has no Safe (a child, or a grown-up no parent has let in). */
internal data class FamilySafeHome(val viewer: FamilyViewer, val projectId: String?)

internal enum class FamilySafeTab { Logins, Documents, People }

private const val FAMILY_SAFE_MAX_BYTES = 4L * 1024 * 1024

/**
 * The parents' project: the oldest live protected project other than the family's own
 * (`findTeamAdminProject`), among the projects this person may open.
 */
internal suspend fun PageSession.familySafeHome(): FamilySafeHome {
    val viewer = familyViewer()
    if (viewer.supervised) return FamilySafeHome(viewer, null)
    val family = familyProjectId() ?: return FamilySafeHome(viewer, null)
    val admin = projRows("/api/v1/tasks/projects").filter {
        it.text("archivedAt").isEmpty() && it.text("deletedAt").isEmpty() &&
            it.text("visibility") == "protected" && it.id != family
    }.minWithOrNull(compareBy<JSONObject>({ it.text("createdAt") }, { it.id }))
    return FamilySafeHome(viewer, admin?.id)
}

internal suspend fun PageSession.familySafeLogins(projectId: String): List<FamilySafeLogin> {
    val collator = Collator.getInstance(copy.locale)
    return projRows("/api/v1/workflows/secrets").filter {
        it.text("scopeType") == "project" && it.text("scopeId") == projectId && it.text("status") == "active"
    }.map(FamilySafeLogin::of).sortedWith { a, b -> collator.compare(a.purpose, b.purpose) }
}

/**
 * The parents' documents. Read through the file path, which keeps nothing: the copy is deleted as
 * soon as it is parsed, so nothing of the Safe stays on the device.
 */
internal suspend fun PageSession.familySafeFiles(projectId: String, cache: java.io.File): FamilySafeFiles {
    val space = post("/api/v1/knowledge/projects/${segment(projectId)}/documents", JSONObject())
    if (space.id.isEmpty()) throw PageFailure("FAMILY_SAFE_NO_SPACE")
    val path = "/api/v1/knowledge/spaces/${segment(space.id)}/page-summaries"
    val read = previewAttachment(path, cache, FAMILY_SAFE_MAX_BYTES) { file ->
        withContext(kotlinx.coroutines.Dispatchers.IO) { JSONObject(file.readText()) }
    }
    val pages = read.rows("data").mapNotNull(DocsPage::of)
        .filter { !it.isFolder && it.status != "archived" && it.value.text("deletedAt").isEmpty() }
        .sortedByDescending { it.updatedAt }
    return FamilySafeFiles(space.id, space.opt("canWrite") != false, pages)
}

internal suspend fun PageSession.familySafeKeepers(projectId: String): FamilySafeKeeperList {
    val rows = mutableListOf<JSONObject>()
    var cursor = ""
    do {
        var path = "/api/v1/identity/people?team=${segment(route.team)}&status=ACTIVE&limit=100"
        if (cursor.isNotEmpty()) path += "&cursor=" + segment(cursor)
        val answer = page(path)
        rows += answer.obj("data").rows("items")
        cursor = answer.obj("meta").text("nextCursor")
    } while (cursor.isNotEmpty() && active())
    val members = projRows("/api/v1/tasks/projects/${segment(projectId)}/members")
        .map { it.text("userId") }.toSet()
    val roles = setOf("owner", "admin")
    val collator = Collator.getInstance(copy.locale)
    val people = rows.filter { it.text("userId").isNotEmpty() }.map {
        FamilySafePerson(
            it.text("userId"), famHouseName(it.text("displayName")),
            it.text("orgRole") in roles || it.text("teamRole") in roles,
        )
    }.sortedWith { a, b -> collator.compare(a.name, b.name) }
    val grownUps = people.filter { !it.parent && it.id != route.user }.filter {
        projObj("/api/v1/identity/people/${segment(it.id)}/supervision").opt("supervised") == false
    }
    return FamilySafeKeeperList(people.filter { it.parent }, grownUps, members)
}
