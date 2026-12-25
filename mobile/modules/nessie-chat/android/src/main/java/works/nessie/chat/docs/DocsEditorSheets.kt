package works.nessie.chat

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.input.KeyboardType
import works.nessie.ui.*

/** Which menu of line kinds is open: what a line becomes, or what is added below it. */
internal data class DocsKindChoice(val path: List<Int>, val turning: Boolean)

private fun PageSession.kindTitle(kind: DocsLineKind): String = when (kind) {
    DocsLineKind.Paragraph -> docs("style.paragraph")
    DocsLineKind.Heading1, DocsLineKind.Heading2, DocsLineKind.Heading3 ->
        docs("style.heading", "level" to kind.headingLevel)
    DocsLineKind.BulletList -> docs("style.bulletList")
    DocsLineKind.NumberedList -> docs("style.numberedList")
    DocsLineKind.TaskList -> docs("style.taskList")
    DocsLineKind.Quote -> docs("style.quote")
    DocsLineKind.Code -> docs("style.code")
    DocsLineKind.Table -> docs("style.table")
    DocsLineKind.Rule -> docs("style.rule")
}

private val DocsLineKind.icon: NessieIconName
    get() = when (this) {
        DocsLineKind.Paragraph -> NessieIconName.TextBlock
        DocsLineKind.Heading1, DocsLineKind.Heading2, DocsLineKind.Heading3 -> NessieIconName.Heading
        DocsLineKind.BulletList -> NessieIconName.List
        DocsLineKind.NumberedList -> NessieIconName.NumberedList
        DocsLineKind.TaskList -> NessieIconName.Checklist
        DocsLineKind.Quote -> NessieIconName.Quote
        DocsLineKind.Code -> NessieIconName.CodeBlock
        DocsLineKind.Table -> NessieIconName.Spreadsheet
        DocsLineKind.Rule -> NessieIconName.Minus
    }

@Composable
internal fun DocsKindSheet(
    editor: DocsEditorSession, choice: DocsKindChoice?, close: () -> Unit, select: (List<Int>) -> Unit,
) {
    val session = editor.session
    val turning = choice?.turning == true
    val inCell = choice != null && editor.blocks.docsCell(choice.path) != null
    // A line cannot turn into a table or a divider, and a table cell takes no table of its own.
    val offered = DocsLineKind.entries.filter { kind ->
        val drawn = kind == DocsLineKind.Table || kind == DocsLineKind.Rule
        !(turning && drawn) && !(inCell && kind == DocsLineKind.Table)
    }
    NessieSheet(session.docs(if (turning) "line.turnInto" else "line.addBelow"), choice != null, close) {
        NessiePageMargin {
            Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(NessieSpace.s8)) {
                for (kind in offered) {
                    NessieLink(session.kindTitle(kind), {
                        if (choice != null) {
                            close()
                            select(
                                editor.edit {
                                    if (choice.turning) it.docsSetKind(choice.path, kind)
                                    else it.docsInsert(choice.path, kind)
                                },
                            )
                        }
                    }, icon = kind.icon)
                }
            }
        }
    }
}

@Composable
internal fun DocsLinkSheet(editor: DocsEditorSession, writing: DocsWriting) {
    val session = editor.session
    val target = writing.linking
    var address by remember(target) { mutableStateOf(target?.href.orEmpty()) }
    var words by remember(target) { mutableStateOf("") }
    val href = address.trim()
    // No address takes away the link the words have.
    val allowed = if (href.isEmpty()) target?.href != null else DocsHTMLReader.isAllowedLink(href)
    val add = NessieSheetAction(session.docs("link.add"), enabled = allowed) {
        if (target != null) {
            writing.place(editor, target.path) { items ->
                val own = words.trim().ifEmpty { href }
                val isNew = target.start == target.end
                val end = if (isNew) items.docsReplace(target.start, target.end, own) else target.end
                items.docsLink(if (isNew) end - own.length else target.start, end, href.ifEmpty { null })
                end
            }
            writing.linking = null
        }
    }
    NessieSheet(session.docs("link.add"), target != null, { writing.linking = null }, confirm = add) {
        NessiePageMargin {
            NessieFormField(session.docs("link.address"), isRequired = target?.href == null) {
                NessieTextField(
                    address, { address = it }, "https://",
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri, autoCorrectEnabled = false),
                )
            }
        }
        // With no words selected, the link brings its own.
        if (target != null && target.start == target.end) {
            NessiePageMargin {
                NessieFormField(session.docs("link.words")) {
                    NessieTextField(words, { words = it }, session.docs("link.words"))
                }
            }
        }
    }
}

@Composable
internal fun DocsDetailsSheet(editor: DocsEditorSession, shown: Boolean, close: () -> Unit) {
    val session = editor.session
    NessieSheet(session.docs("action.details"), shown, close) {
        NessiePageMargin {
            NessieFormField(session.docs("field.labels")) {
                NessieTextField(editor.labels, { editor.relabel(it) }, session.docs("field.labelsPlaceholder"))
            }
        }
        NessiePageMargin {
            NessieFormField(session.docs("field.summary")) {
                NessieTextArea(editor.summary, { editor.summarise(it) }, session.docs("field.summary"))
            }
        }
    }
}

@Composable
internal fun DocsVersionSheet(editor: DocsEditorSession, shown: Boolean, close: () -> Unit) {
    val session = editor.session
    var comment by remember(shown) { mutableStateOf("") }
    val name = NessieSheetAction(session.docs("action.nameVersionSubmit"), enabled = comment.isNotBlank()) {
        editor.name(comment.trim())
        close()
    }
    NessieSheet(session.docs("title.nameVersion"), shown, close, confirm = name) {
        NessiePageMargin {
            NessieFormField(session.docs("field.changeComment")) {
                NessieTextField(comment, { comment = it }, session.docs("field.changeCommentPlaceholder"))
            }
        }
    }
}
