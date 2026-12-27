package works.nessie.chat

import android.content.ContentResolver
import android.net.Uri
import android.provider.OpenableColumns
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONObject

/** How a file is shown, decided by its name: the same names the web reads. */
internal enum class DocsFileKind {
    Markdown,
    Archive,

    Web,

    /** An SVG file, drawn here. */
    Drawing,
    Other,
    ;

    companion object {
        private val archive = Regex("""\.(zip|rar|tar|gz|tgz|tbz2?|txz|7z|tar\.(bz2|xz))$""")

        /**
         * Whether an upload of this name becomes a spreadsheet, as the web's upload queue decides it. An old `.xls`
         * cannot be read and is kept as the file it is.
         */
        fun makesSpreadsheet(name: String): Boolean =
            name.substringAfterLast('.', "").lowercase() in setOf("xlsx", "csv", "tsv")

        fun of(name: String): DocsFileKind {
            val lower = name.lowercase()
            val ending = lower.substringAfterLast('.', "")
            return when {
                ending in setOf("md", "markdown", "mdx") -> Markdown
                archive.containsMatchIn(lower) -> Archive
                ending in setOf("html", "htm", "xhtml") -> Web
                ending == "svg" -> Drawing
                else -> Other
            }
        }
    }
}

/** A file picked on this device, as the upload needs it. */
internal class DocsPickedFile(val uri: Uri, val name: String, val mime: String) {
    companion object {
        suspend fun of(resolver: ContentResolver, uri: Uri): DocsPickedFile = withContext(Dispatchers.IO) {
            val found = resolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use {
                if (it.moveToFirst()) it.getString(0) else null
            }
            val name = found?.ifBlank { null } ?: uri.lastPathSegment?.substringAfterLast('/').orEmpty()
            DocsPickedFile(uri, name.ifBlank { "file" }, resolver.getType(uri) ?: "application/octet-stream")
        }
    }
}

private fun versionPath(page: DocsPage, version: DocsVersion) =
    "/api/v1/knowledge/pages/${segment(page.id)}/versions/${segment(version.id)}"

internal fun DocsApi.downloadPath(page: DocsPage, version: DocsVersion): String =
    versionPath(page, version) + "/download"

internal suspend fun DocsApi.uploadFile(
    session: PageSession, spaceId: String, parentId: String?, file: DocsPickedFile,
): DocsPage {
    var path = "/api/v1/knowledge/spaces/${segment(spaceId)}/files"
    if (parentId != null) path += "?parentPageId=" + segment(parentId)
    return DocsPage.of(session.upload(file.uri.toString(), file.name, file.mime, path))
        ?: throw PageFailure(pageMissing)
}

/**
 * A new version of a file, refused when somebody else added one since this one was read. Without [seal] the version
 * stays open and takes this person's next saves too. Answers what was stored.
 */
internal suspend fun DocsApi.uploadVersion(
    session: PageSession, page: DocsPage, file: DocsPickedFile, over: DocsFileRevision? = null, seal: Boolean = true,
): DocsVersion? {
    // An editor names the version its words were read from, so a page refreshed behind it cannot overwrite.
    val fields = mutableMapOf("version" to seal.toString())
    (over ?: page.latestVersion?.file)?.let {
        fields["baseVersionId"] = it.id
        fields["baseDraftRevision"] = it.draft.toString()
    }
    val path = "/api/v1/knowledge/pages/${segment(page.id)}/file-version"
    return DocsVersion.of(session.upload(file.uri.toString(), file.name, file.mime, path, fields = fields))
}

internal suspend fun DocsApi.archive(session: PageSession, page: DocsPage, version: DocsVersion): JSONObject =
    session.get(versionPath(page, version) + "/archive")

internal suspend fun DocsApi.archiveEntry(
    session: PageSession, page: DocsPage, version: DocsVersion, name: String,
): JSONObject = session.get(versionPath(page, version) + "/archive/entry?path=" + segment(name))

internal suspend fun DocsApi.unarchive(session: PageSession, page: DocsPage, version: DocsVersion) {
    session.post(versionPath(page, version) + "/unarchive", JSONObject())
}
