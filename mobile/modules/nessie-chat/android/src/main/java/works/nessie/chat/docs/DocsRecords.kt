package works.nessie.chat

import org.json.JSONObject
import works.nessie.ui.NessieTone

/** One saved state of a document or file. */
internal class DocsVersion(val value: JSONObject) {
    val id = value.id
    val number = value.optInt("versionNumber", 0)
    val body = value.text("body")
    val attachmentId = value.text("attachmentId")
    val changeComment = value.text("changeComment")
    val createdAt = value.text("createdAt")
    val draftRevision = value.optInt("draftRevision", 0)
    val authorType = value.text("authorType")
    val authorId = value.text("authorId")

    /** Which saved state of a file this is. */
    val file: DocsFileRevision get() = DocsFileRevision(id, number, draftRevision)

    companion object {
        fun of(value: JSONObject?): DocsVersion? = value?.takeIf { it.id.isNotEmpty() }?.let(::DocsVersion)
    }
}

/** A page of a space: a document, a folder, a file, a spreadsheet or a package. */
internal class DocsPage(val value: JSONObject) {
    val id = value.id
    val spaceId = value.text("spaceId")
    val title = value.text("title")
    val isFolder = value.text("kind") == "folder" || value.optBoolean("isFolder")
    val kind = if (isFolder) "folder" else value.text("kind")
    val status = value.text("status")
    val summary = value.text("summary")
    val labels: List<String> = value.strings("labels")
    val parentId = value.text("parentPageId")
    val mime = value.text("mime")
    val sizeBytes = value.text("sizeBytes")
    val updatedAt = value.text("updatedAt")
    val latestVersion = DocsVersion.of(value.optJSONObject("latestVersion"))
    val publishedVersion = DocsVersion.of(value.optJSONObject("publishedVersion"))
    val publishedReadOnly = value.optBoolean("publishedReadOnly")
    val revision = value.optInt("revision")

    /** The version a reader sees: what was published for a published document, the latest for everything else. */
    val shown: DocsVersion? get() = if (publishedReadOnly) publishedVersion else latestVersion

    /** A document or file whose draft a person may publish. An agent's own rules in a file have no such step. */
    val canPublish: Boolean
        get() {
            val isRules = value.text("documentRole") in setOf("identity", "working_rules")
            val publishes = kind == "document" || kind == "file" && !isRules
            return publishes && status == "draft" && !publishedReadOnly
        }

    /** The state of the page in the tone every list gives it. */
    val tone: NessieTone
        get() = when (status) {
            "published" -> NessieTone.Success
            "draft" -> NessieTone.Warning
            else -> NessieTone.Neutral
        }

    companion object {
        fun of(value: JSONObject): DocsPage? = value.takeIf { it.id.isNotEmpty() }?.let(::DocsPage)
    }
}

/** Localized text from `Docs.xcstrings` with `{{placeholder}}` substitution. */
internal fun PageSession.docs(key: String, vararg values: Pair<String, Any?>): String =
    copy.text("Docs", key, *values)

/** The words of a spreadsheet, from `Sheets.xcstrings`. */
internal fun PageSession.sheets(key: String, vararg values: Pair<String, Any?>): String =
    copy.text("Sheets", key, *values)

internal fun PageSession.sheetsCount(key: String, count: Int): String =
    sheets("${key}_${docsForm(count)}", "count" to count)

private fun PageSession.docsForm(count: Int): String = when {
    count == 1 -> "one"
    copy.locale.language in setOf("cs", "sk", "uk") && count in 2..4 -> "few"
    else -> "other"
}

/** A counted line, in the form the language uses for that count. */
internal fun PageSession.docsCount(key: String, count: Int): String {
    val form = docsForm(count)
    val specific = docs("${key}_$form", "count" to count)
    if (specific != "${key}_$form") return specific
    return docs("${key}_other", "count" to count)
}

/** What to say when a write was refused: the server's sentence when it gave one. */
internal fun Exception.refusal(fallback: String): String =
    (this as? PageFailure)?.detail?.opt("message") as? String ?: fallback

/** Reads and writes of documents, folders and files. Field names follow `packages/schemas`. */
internal object DocsApi {
    const val pageMissing = "KNOWLEDGE_PAGE_NOT_FOUND"

    suspend fun page(session: PageSession, id: String): DocsPage =
        DocsPage.of(session.projObj("/api/v1/knowledge/pages/${segment(id)}"))
            ?: throw PageFailure(pageMissing)

    /** Whether this person may change the page: by its space, or by a share that lets them write. */
    suspend fun canEdit(session: PageSession, page: DocsPage): Boolean {
        if (page.publishedReadOnly) return false
        val found = session.projObj("/api/v1/knowledge/directory/pages/${segment(page.id)}")
        if (!found.optBoolean("listInSpace")) return found.optBoolean("canEditSharedPage")
        val space = session.projObj("/api/v1/knowledge/directory/spaces/${segment(page.spaceId)}")
        return space.obj("root").optBoolean("canWrite")
    }

    /** Publishes exactly the version the page holds, if nobody has written since. */
    suspend fun publish(session: PageSession, page: DocsPage): DocsPage {
        val path = "/api/v1/knowledge/pages/${segment(page.id)}/publish"
        val body = JSONObject().put("expectedVersionId", page.latestVersion?.id.orEmpty())
        return DocsPage.of(session.fenced(path, "POST", body, page.revision)) ?: throw PageFailure(pageMissing)
    }

    /** A new name. Nothing else about the page is sent, so nothing else about it can change. */
    suspend fun rename(session: PageSession, id: String, title: String): DocsPage {
        val path = "/api/v1/knowledge/pages/${segment(id)}"
        val saved = session.exchange(path, "PATCH", JSONObject().put("title", title)).obj("data")
        return DocsPage.of(saved) ?: throw PageFailure(pageMissing)
    }
}
