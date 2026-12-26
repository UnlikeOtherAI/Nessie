package works.nessie.chat

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.TextRange
import works.nessie.ui.*

/** One row of the editor. The chosen row is a text field; the others read as the document does. */
@Composable
internal fun DocsEditorLineView(
    editor: DocsEditorSession, line: DocsEditorLine, writing: DocsWriting, isQuiet: Boolean,
) {
    val session = editor.session
    val selected = writing.selected == line.path
    val runs = when (val block = line.block) {
        is DocsBlock.Paragraph -> block.items
        is DocsBlock.Heading -> block.items
        else -> null
    }
    val indent = NessieSpace.s16 * (line.depth - 1).coerceAtLeast(0)
    val cell = if (line.row != null && line.column != null) {
        session.docs("line.cell", "row" to line.row, "column" to line.column)
    } else {
        null
    }
    val caption = cell
        ?: if (line.block is DocsBlock.Table) session.docs("style.table")
        else if (line.quoted) session.docs("line.quoted")
        else null
    Row(
        Modifier.fillMaxWidth().padding(start = indent),
        horizontalArrangement = Arrangement.spacedBy(NessieSpace.s8),
    ) {
        DocsEditorMark(editor, line)
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(NessieSpace.s4)) {
            if (caption != null) {
                NessieText(caption, role = NessieTextRole.Caption, color = NessieColorRole.InkMuted)
            }
            when {
                runs != null && selected -> DocsLineEditor(editor, line, runs, writing)
                line.isText && selected -> NessieTextArea(
                    line.text, { value -> editor.edit { it.docsType(line.path, value) } },
                    session.docs("field.editor"), minLines = 1, maxLines = 12,
                )
                line.isText -> Box(Modifier.fillMaxWidth().heightIn(min = NessieSize.touchTarget)) {
                    if (line.text.isEmpty()) {
                        NessieText(session.docs("line.empty"), color = NessieColorRole.InkMuted)
                    } else {
                        DocsBlockView(session, line.block) {}
                    }
                    // Lies over the line, so a tap chooses it instead of following a link in it.
                    NessiePressable({ choose(writing, line) }, Modifier.matchParentSize(), label = line.text) {}
                }
                line.block !is DocsBlock.Table -> DocsBlockView(session, line.block) {}
            }
        }
        // A picture or a table cannot be chosen by writing in it, so its menu always stands there.
        if (!isQuiet || selected || !line.isText) NessieMoreButton(lineMenu(editor, line, writing))
    }
}

/** The caret opens behind the last word of the line. */
private fun choose(writing: DocsWriting, line: DocsEditorLine) {
    writing.selection = TextRange(line.text.length)
    writing.selected = line.path
}

@Composable
private fun DocsEditorMark(editor: DocsEditorSession, line: DocsEditorLine) {
    when (val marker = line.marker) {
        DocsMarker.None -> Unit
        DocsMarker.Bullet -> NessieText("•", color = NessieColorRole.InkMuted)
        is DocsMarker.Number -> NessieText("${marker.value}.", color = NessieColorRole.InkMuted)
        is DocsMarker.Task -> NessieIconButton(
            if (marker.checked) NessieIconName.CheckboxOn else NessieIconName.CheckboxOff, line.text,
            { editor.edit { it.docsCheck(line.path) } },
        )
    }
}

private fun lineMenu(
    editor: DocsEditorSession, line: DocsEditorLine, writing: DocsWriting,
): List<List<NessieMenuItem>> {
    val session = editor.session
    val path = line.path
    fun item(key: String, icon: NessieIconName, run: () -> Unit) =
        NessieMenuItem(session.docs(key), icon, onClick = run)
    fun select(place: List<Int>) { writing.selected = place }

    val kind = buildList {
        if (line.isText) {
            add(item("line.turnInto", NessieIconName.TextFormat) { writing.kinds = DocsKindChoice(path, true) })
        }
        add(item("line.addBelow", NessieIconName.Plus) { writing.kinds = DocsKindChoice(path, false) })
        add(item("line.addPicture", NessieIconName.Image) { writing.inserting = DocsInsertion.Picture(path) })
    }
    val places = buildList {
        add(item("line.moveUp", NessieIconName.ArrowUp) { select(editor.edit { it.docsMove(path, -1) }) })
        add(item("line.moveDown", NessieIconName.ArrowDown) { select(editor.edit { it.docsMove(path, 1) }) })
        if (editor.blocks.docsItemPlace(path) != null) {
            add(item("line.indent", NessieIconName.ArrowRight) { select(editor.edit { it.docsIndent(path) }) })
            add(item("line.outdent", NessieIconName.ArrowLeft) { select(editor.edit { it.docsOutdent(path) }) })
        }
    }
    val table = if (editor.blocks.docsCell(path) == null) {
        emptyList()
    } else {
        listOf(
            Triple(DocsTableChange.AddRow, "line.addRow", NessieIconName.Rows),
            Triple(DocsTableChange.AddColumn, "line.addColumn", NessieIconName.Columns),
            Triple(DocsTableChange.RemoveRow, "line.removeRow", NessieIconName.Minus),
            Triple(DocsTableChange.RemoveColumn, "line.removeColumn", NessieIconName.MinusCircle),
        ).map { (change, key, icon) -> item(key, icon) { select(editor.edit { it.docsTable(path, change) }) } }
    }
    val remove = NessieMenuItem(session.docs("action.delete"), NessieIconName.Trash, destructive = true) {
        writing.selected = null
        editor.edit { it.docsDelete(path) }
    }
    return listOf(kind, places, table, listOf(remove)).filter { it.isNotEmpty() }
}
