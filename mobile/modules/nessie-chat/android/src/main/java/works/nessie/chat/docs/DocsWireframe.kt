package works.nessie.chat

import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.*

/** One file of a wireframe as it can be shown: a page to draw, or the words of a file that is none. */
internal class DocsWireframeView(
    val mode: String,
    val pages: List<Page>,
    val path: String?,
    val name: String?,
    val document: NessieDrawnDocument?,
    val source: String?,
    val invalid: Boolean,
) {
    data class Page(val path: String, val name: String)

    companion object {
        fun of(value: JSONObject) = DocsWireframeView(
            value.text("mode"), value.rows("pages").map { Page(it.text("path"), it.text("name")) },
            value.opt("path") as? String, value.opt("name") as? String,
            value.optJSONObject("document")?.let { NessieDrawnDocument.read(it) },
            value.opt("source") as? String, value.optBoolean("invalid"),
        )
    }
}

/** What a tap did. */
internal class DocsWireframeTurn(
    val document: NessieDrawnDocument?,
    val notices: List<Notice>,
    val ask: DocsWireframeQuestion?,
    /** Milliseconds until something closes by itself. */
    val later: Long?,
    val page: String?,
    val sibling: String?,
) {
    data class Notice(val kind: String, val detail: String) {
        fun words(session: PageSession): String = when (kind) {
            "submitted" -> session.docs("wireframe.submitted", "values" to detail)
            "action" -> session.docs("wireframe.triggered", "name" to detail)
            else -> session.docs("wireframe.actionError")
        }
    }

    companion object {
        fun of(value: JSONObject) = DocsWireframeTurn(
            value.optJSONObject("document")?.let { NessieDrawnDocument.read(it) },
            value.rows("notices").map { Notice(it.text("kind"), it.text("detail")) },
            value.optJSONObject("ask")?.let(DocsWireframeQuestion::of),
            if (value.has("later")) value.optLong("later") else null,
            value.opt("page") as? String, value.opt("sibling") as? String,
        )
    }
}

/** A field of the wireframe that somebody tapped. */
internal data class DocsWireframeQuestion(
    val key: String, val label: String, val value: String, val kind: String, val options: List<Option>,
) {
    data class Option(val value: String, val title: String)

    companion object {
        fun of(value: JSONObject) = DocsWireframeQuestion(
            value.text("key"), value.text("label"), value.text("value"), value.text("kind"),
            value.rows("options").map { Option(it.text("value"), it.text("title")) },
        )
    }
}

/** Packages of one folder that know each other's routes: a large prototype is split across them. */
internal data class DocsWireframeSibling(val pageId: String, val routes: Map<String, String>)

internal object DocsWireframeApi {
    private fun path(id: String) = "/api/v1/knowledge/pages/${segment(id)}/package"

    fun address(pageId: String, file: String): String =
        docsQuery("/knowledge-base/pages/${segment(pageId)}", "wfPackage" to pageId, "wfFile" to file)

    /** What a new wireframe holds: two pages that lead to each other, made by the code the web makes them with. */
    suspend fun starter(session: PageSession, title: String): String {
        val request = JSONObject().put("screen", "").put("action", "startWireframe").put("title", title)
            .put("home", session.docs("wireframe.home")).put("about", session.docs("wireframe.about"))
            .put("footer", session.docs("wireframe.footer"))
        return DrawingReader.ask(request) { it.text("body") }?.ifEmpty { null } ?: throw DrawingFailure()
    }

    /** Cards or lines, for everybody who opens the wireframe. */
    suspend fun style(session: PageSession, page: DocsPage, mode: String) {
        val change = JSONObject().put("type", "set_mode").put("mode", mode)
        val body = JSONObject().put("revision", page.revision).put("operations", JSONArray().put(change))
        session.exchange(path(page.id), "PATCH", body)
    }

    /** The routes of one package, or null when it left the folder or this person may not see it. */
    suspend fun sibling(session: PageSession, id: String, page: DocsPage): DocsWireframeSibling? {
        val index = try {
            session.get(path(id) + "/routes")
        } catch (error: PageFailure) {
            if (error.accessLost) return null
            throw error
        }
        if (index.text("spaceId") != page.spaceId || index.text("parentPageId") != page.parentId) return null
        return DocsWireframeSibling(id, index.rows("routes").associate { it.text("id") to it.text("file") })
    }

    suspend fun siblings(session: PageSession, page: DocsPage): List<DocsWireframeSibling> =
        DocsApi.pages(session, page.spaceId)
            .filter { it.kind == "package" && it.parentId == page.parentId && it.id != page.id }
            .mapNotNull { sibling(session, it.id, page) }
}
