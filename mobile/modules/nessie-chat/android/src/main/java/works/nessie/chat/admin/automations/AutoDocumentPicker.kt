package works.nessie.chat

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue

/** Which space, and which file or folder of it (`useDocumentPicker`), as two selects. */
internal class AutoDocumentPicker(private val folder: Boolean) {
    private var chosenSpace by mutableStateOf<String?>(null)
    private val spaces = AutoPages()
    private val pages = AutoQuery()

    /** The reads behind the lines. [space] is the one already selected. */
    @Composable
    fun Load(session: AdminSession, space: String, enabled: Boolean = true) {
        val listed = spaces.path("/api/v1/knowledge/spaces")
        AutoLoad(listed, enabled) { if (enabled) spaces.load(session, listed) }
        val current = chosenSpace ?: space
        AutoLoad(current) {
            pages.load(session, if (current.isEmpty()) null else {
                "/api/v1/knowledge/spaces/" + segment(current) + "/page-summaries"
            })
        }
    }

    private fun options(space: String): List<AutoValue> = pages.data?.items.orEmpty().filter { page ->
        val kind = page["kind"].text
        page["spaceId"].text == space && if (folder) kind == "folder" else kind == "file" || kind == "spreadsheet"
    }

    /** The picker's lines. [pick] gets the space, and the page once one is chosen. */
    fun items(
        lines: AutoLines, label: String, selected: String, space: String, disabled: Boolean = false,
        pick: (String, AutoValue?) -> Unit,
    ): Unit = with(lines) {
        val prefix = if (folder) "folder-" else "file-"
        val failed = adminText("knowledgeContent.documentPicker.loadError")
        val current = chosenSpace ?: space
        if (!pending(spaces, failed, prefix + "spaces-")) {
            val title = adminText("knowledgeContent.documentPicker.space", "label" to label)
            val listed = spaces.rows.firstOrNull { it.id == current }
            if (disabled) {
                row(prefix + "space", title, listed?.get("name")?.text)
            } else {
                val none = "" to adminText("knowledgeContent.documentPicker.chooseSpace")
                select(prefix + "space", title, listed?.id.orEmpty(),
                    listOf(none) + spaces.rows.map { it.id to it["name"].text }) { next ->
                    chosenSpace = next
                    if (folder) pick(next, null)
                }
                pager(spaces, prefix + "pager")
            }
        }
        if (current.isEmpty() || pending(pages, failed, prefix + "pages-")) return@with
        val options = options(current)
        val chosen = options.firstOrNull { it.id == selected }
        if (disabled) return@with row(prefix + "document", label, chosen?.get("title")?.text)
        val none = if (folder) {
            adminText("knowledgeContent.documentPicker.spaceRoot")
        } else {
            adminText("knowledgeContent.documentPicker.chooseFile")
        }
        select(prefix + "document", label, chosen?.id.orEmpty(),
            listOf("" to none) + options.map { it.id to it["title"].text }) { next ->
            pick(current, options.firstOrNull { it.id == next })
        }
    }
}
