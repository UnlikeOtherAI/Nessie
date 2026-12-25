package works.nessie.chat

import java.io.File
import java.util.UUID
import java.util.zip.ZipEntry
import java.util.zip.ZipOutputStream
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/** Takes pages off the server to hand to another app: one file as it is, anything more as a ZIP of the folders. */
internal object DocsDownload {
    /** The web's own limits on one download. */
    private const val MAXIMUM_ITEMS = 500
    const val MAXIMUM_BYTES = 60L * 1024 * 1024

    private class Entry(val page: DocsPage, val folder: String)

    class Prepared(val file: File, val mime: String)

    class TooLarge : Exception()

    suspend fun prepare(session: PageSession, pages: List<DocsPage>, cache: File): Prepared {
        val entries = entries(session, pages)
        val one = pages.singleOrNull()?.takeIf { !it.isFolder }
        val used = mutableSetOf<String>()
        if (one != null) {
            val (name, file) = fetch(session, one, cache)
            val target = File(cache, name)
            withContext(Dispatchers.IO) { if (file != target) file.copyTo(target, overwrite = true) }
            return Prepared(target, one.mime.ifEmpty { "application/octet-stream" })
        }
        val archive = File(cache, cleanName(session.docs("download.name")) + ".zip")
        val output = withContext(Dispatchers.IO) { ZipOutputStream(archive.outputStream().buffered()) }
        var total = 0L
        output.use { zip ->
            for (entry in entries.second) {
                val (name, file) = fetch(session, entry.page, cache)
                total += file.length()
                if (total > MAXIMUM_BYTES) throw TooLarge()
                withContext(Dispatchers.IO) {
                    zip.putNextEntry(ZipEntry(unique(entry.folder + name, used)))
                    file.inputStream().use { it.copyTo(zip) }
                    zip.closeEntry()
                }
            }
            withContext(Dispatchers.IO) {
                for (folder in entries.first) {
                    zip.putNextEntry(ZipEntry("$folder/"))
                    zip.closeEntry()
                }
            }
        }
        return Prepared(archive, "application/zip")
    }

    /** The folders the selection stands for, and every file with the folder it belongs in. */
    private suspend fun entries(session: PageSession, pages: List<DocsPage>): Pair<List<String>, List<Entry>> {
        val spaces = mutableMapOf<String, List<DocsPage>>()
        val folders = mutableListOf<String>()
        val files = mutableListOf<Entry>()
        val seen = mutableSetOf<String>()
        val used = mutableSetOf<String>()
        val queue = ArrayDeque(pages.map { Entry(it, "") })
        while (queue.isNotEmpty()) {
            val entry = queue.removeFirst()
            if (!seen.add(entry.page.id)) continue
            if (seen.size > MAXIMUM_ITEMS) throw TooLarge()
            if (!entry.page.isFolder) {
                files += entry
                continue
            }
            val folder = unique(entry.folder + cleanName(entry.page.title), used)
            folders += folder
            val all = spaces.getOrPut(entry.page.spaceId) { DocsApi.pages(session, entry.page.spaceId) }
            queue.addAll(all.filter { it.parentId == entry.page.id }.map { Entry(it, "$folder/") })
        }
        return folders to files
    }

    /** One page's bytes in the cache, and the name they should carry. */
    private suspend fun fetch(session: PageSession, listed: DocsPage, cache: File): Pair<String, File> {
        var name = cleanName(listed.title)
        val base = "/api/v1/knowledge/pages/${segment(listed.id)}"
        val page = if (listed.kind == "package") listed else DocsApi.page(session, listed.id)
        if (page.kind == "document") {
            val body = page.shown?.body ?: throw PageFailure(DocsApi.pageMissing)
            name += if (DocsHTMLReader.isRichText(body)) ".html" else ".md"
            val file = File(cache, "docs-${UUID.randomUUID()}")
            withContext(Dispatchers.IO) { file.writeText(body) }
            return name to file
        }
        val path = if (page.kind == "package") {
            if (!name.lowercase().endsWith(".wf.zip")) name += ".wf.zip"
            "$base/package/download"
        } else {
            val version = page.latestVersion ?: page.publishedVersion ?: throw PageFailure(DocsApi.pageMissing)
            if (page.kind == "spreadsheet") {
                name += ".xlsx"
                "$base/spreadsheet/export?format=xlsx&versionId=" + segment(version.id)
            } else {
                "$base/versions/${segment(version.id)}/download"
            }
        }
        return name to pageCacheFile(session.download(path, name, MAXIMUM_BYTES), cache)
    }

    /** A title as a file name that every system accepts. */
    fun cleanName(title: String): String {
        val safe = title.take(120).map { if (it.code < 32 || it in "<>:\"/\\|?*") '_' else it }
            .joinToString("").trim('.', ' ')
        return safe.ifEmpty { "Document" }
    }

    private fun unique(path: String, used: MutableSet<String>): String {
        val slash = path.lastIndexOf('/')
        val dot = path.lastIndexOf('.')
        val ending = if (dot > slash + 1) path.substring(dot) else ""
        val base = path.removeSuffix(ending)
        var candidate = path
        var suffix = 1
        while (!used.add(candidate.lowercase())) candidate = "$base (${++suffix})$ending"
        return candidate
    }
}
