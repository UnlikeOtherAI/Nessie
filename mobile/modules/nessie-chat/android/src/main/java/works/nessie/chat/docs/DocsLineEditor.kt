package works.nessie.chat

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.runtime.*
import androidx.compose.ui.text.TextRange
import works.nessie.ui.*

/** Where a link goes: the words that get it, or the link that is being changed. [href] is the address they have. */
internal data class DocsLinkTarget(val path: List<Int>, val start: Int, val end: Int, val href: String?)

/** What the rows of the editor share: the line a person is writing in, the words selected there, and what is open. */
@Stable
internal class DocsWriting {
    var selected by mutableStateOf<List<Int>?>(null)
    /** The words selected in the chosen line, or the caret in it. */
    var selection by mutableStateOf(TextRange.Zero)
    var kinds by mutableStateOf<DocsKindChoice?>(null)
    var linking by mutableStateOf<DocsLinkTarget?>(null)
    var inserting by mutableStateOf<DocsInsertion?>(null)
    /** The sheets about the page as a whole. */
    var details by mutableStateOf(false)
    var naming by mutableStateOf(false)

    /** Changes the runs of a line. [change] says where the caret then stands. */
    fun place(editor: DocsEditorSession, path: List<Int>, change: (MutableList<DocsInline>) -> Int) {
        var caret = selection.max
        editor.edit { blocks -> blocks.docsRuns(path) { caret = change(it) } }
        selection = TextRange(caret)
    }
}

/** The line a person is writing: its words in their styles, and the web editor's tools for the words selected. */
@Composable
internal fun DocsLineEditor(
    editor: DocsEditorSession, line: DocsEditorLine, items: List<DocsInline>, writing: DocsWriting,
) {
    // Marks chosen with no words selected. The next typed word takes them.
    var pending by remember(line.path) { mutableStateOf<Set<DocsMark>?>(null) }
    val selection = writing.selection
    val runs = remember(items) { items.map { it.editorRun() } }
    val marks = markTools(editor, line.path, items, selection, pending) { pending = it }
    Column(verticalArrangement = Arrangement.spacedBy(NessieSpace.s4)) {
        NessieFormatBar(marks + kindTools(editor, line.path, writing) + linkTools(editor, line.path, items, writing))
        NessieStyledTextArea(
            runs, selection,
            onSelectionChange = {
                writing.selection = it
                pending = null
            },
            onEdit = { replaced, text ->
                val taken = pending
                writing.place(editor, line.path) { it.docsReplace(replaced.min, replaced.max, text, taken) }
                pending = null
            },
            placeholder = editor.session.docs("field.editor"),
            takesFocus = true,
        )
    }
}

private fun markTools(
    editor: DocsEditorSession, path: List<Int>, items: List<DocsInline>, selection: TextRange,
    pending: Set<DocsMark>?, choose: (Set<DocsMark>) -> Unit,
): List<NessieFormatItem> {
    val active = pending ?: items.docsMarks(selection.min, selection.max)
    fun tool(mark: DocsMark, key: String, icon: NessieIconName) =
        NessieFormatItem(editor.session.docs(key), icon, isActive = mark in active) {
            if (selection.collapsed) {
                choose(active.docsToggled(mark))
            } else {
                editor.edit { blocks ->
                    blocks.docsRuns(path) { it.docsToggle(mark, selection.min, selection.max) }
                }
            }
        }
    return listOf(
        tool(DocsMark.Bold, "mark.bold", NessieIconName.Bold),
        tool(DocsMark.Italic, "mark.italic", NessieIconName.Italic),
        tool(DocsMark.Underline, "mark.underline", NessieIconName.Underline),
        tool(DocsMark.Strike, "mark.strike", NessieIconName.Strikethrough),
        tool(DocsMark.Code, "mark.code", NessieIconName.Code),
    )
}

/** What the line as a whole is. Choosing what it already is makes it a paragraph again. */
private fun kindTools(editor: DocsEditorSession, path: List<Int>, writing: DocsWriting): List<NessieFormatItem> {
    val session = editor.session
    val active = editor.blocks.docsKinds(path)
    fun tool(kind: DocsLineKind, label: String, icon: NessieIconName? = null, title: String = "") =
        NessieFormatItem(label, icon, title, kind in active) {
            val back = kind.headingLevel != null && kind in active
            writing.selected = editor.edit { it.docsSetKind(path, if (back) DocsLineKind.Paragraph else kind) }
        }
    return listOf(
        tool(DocsLineKind.Heading1, session.docs("style.heading", "level" to 1), title = "H1"),
        tool(DocsLineKind.Heading2, session.docs("style.heading", "level" to 2), title = "H2"),
        tool(DocsLineKind.BulletList, session.docs("style.bulletList"), NessieIconName.List),
        tool(DocsLineKind.NumberedList, session.docs("style.numberedList"), NessieIconName.NumberedList),
        tool(DocsLineKind.Quote, session.docs("style.quote"), NessieIconName.Quote),
        tool(DocsLineKind.Code, session.docs("style.code"), NessieIconName.CodeBlock),
    )
}

private fun linkTools(
    editor: DocsEditorSession, path: List<Int>, items: List<DocsInline>, writing: DocsWriting,
): List<NessieFormatItem> {
    val session = editor.session
    val selection = writing.selection
    val around = items.docsLinkAround(selection.min, selection.max)
    return buildList {
        add(NessieFormatItem(session.docs("link.add"), NessieIconName.Link, isActive = around != null) {
            writing.linking =
                DocsLinkTarget(path, around?.start ?: selection.min, around?.end ?: selection.max, around?.href)
        })
        if (around != null) {
            add(NessieFormatItem(session.docs("link.remove"), NessieIconName.LinkRemove) {
                editor.edit { blocks -> blocks.docsRuns(path) { it.docsLink(around.start, around.end, null) } }
            })
        }
        add(NessieFormatItem(session.docs("link.document"), NessieIconName.Document) {
            writing.inserting = DocsInsertion.DocumentLink(path, selection.min, selection.max)
        })
    }
}

/** The run as the editor shows it. A name and a link to a page look like links, because they go as a whole. */
private fun DocsInline.editorRun(): NessieRichRun = when (this) {
    is DocsInline.Text, is DocsInline.Link -> NessieRichRun(
        words, bold = DocsMark.Bold in marks, italic = DocsMark.Italic in marks, code = DocsMark.Code in marks,
        strike = DocsMark.Strike in marks, underline = DocsMark.Underline in marks,
        target = if (this is DocsInline.Link) href else null,
    )
    is DocsInline.Wikilink, is DocsInline.Mention -> NessieRichRun(words, target = words)
    DocsInline.LineBreak -> NessieRichRun("\n")
}
