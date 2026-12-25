package works.nessie.chat

import android.content.Context
import android.util.AtomicFile
import org.json.JSONObject
import java.io.File

/** The labels a person typed, one by one. */
internal fun docsLabelNames(labels: String): List<String> =
    labels.split(',').map { it.trim() }.filter { it.isNotEmpty() }

/** The parts of a document a person changed that the server has not confirmed. */
internal data class DocsDraft(
    /** The revision the words were written over. */
    val revision: Int,
    val writtenAt: Long,
    val title: String? = null,
    val labels: String? = null,
    val summary: String? = null,
    val body: String? = null,
) {
    /** Whether the server already holds every word of this draft. */
    fun isStoredIn(page: DocsPage, content: DocsContent): Boolean {
        val blocks = content.blocks.ifEmpty { listOf(DocsBlock.Paragraph(emptyList())) }
        return (title ?: page.title) == page.title &&
            (labels?.let(::docsLabelNames) ?: page.labels) == page.labels &&
            (summary ?: page.summary) == page.summary &&
            (body == null || body == DocsContent.stored(content.markdown, blocks))
    }
}

/**
 * Unsaved words on the device, one file per server, team and document. They outlast the editor, the app and a change
 * of team, and go when that person signs out ([PersonStore]).
 */
internal class DocsDraftStore(context: Context, route: PageRoute, pageId: String) {
    private val people = PersonStore.files(context)
    private val user = route.user
    private val file = AtomicFile(
        people.item(
            listOf(route.origin, route.organization, route.team, pageId).joinToString("|")
                .let(PersonFiles::digest) + ".json",
            PersonShelf.Documents, user,
        ),
    )

    fun read(): DocsDraft? {
        if (!file.baseFile.exists() && !File(file.baseFile.path + ".bak").exists()) return null
        val stored = JSONObject(file.readFully().decodeToString())
        fun part(name: String) = if (stored.has(name)) stored.getString(name) else null
        return DocsDraft(
            stored.getInt("revision"), stored.getLong("writtenAt"),
            part("title"), part("labels"), part("summary"), part("body"),
        )
    }

    fun write(draft: DocsDraft) {
        val stored = JSONObject().put("revision", draft.revision).put("writtenAt", draft.writtenAt)
            .putOpt("title", draft.title).putOpt("labels", draft.labels)
            .putOpt("summary", draft.summary).putOpt("body", draft.body)
        people.open(file.baseFile, user)
        val stream = file.startWrite()
        try {
            stream.write(stored.toString().toByteArray())
            file.finishWrite(stream)
        } catch (error: Exception) {
            file.failWrite(stream)
            throw error
        }
    }

    fun clear() {
        file.delete()
        check(!file.baseFile.exists()) { "The held words could not be removed" }
    }
}
