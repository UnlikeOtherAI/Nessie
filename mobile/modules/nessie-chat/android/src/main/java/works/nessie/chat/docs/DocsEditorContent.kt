package works.nessie.chat

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalView
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.findViewTreeLifecycleOwner
import kotlinx.coroutines.launch
import works.nessie.ui.*

/** What can be done with the page being written as a whole. */
@Composable
internal fun docsEditorActions(editor: DocsEditorSession, writing: DocsWriting): List<NessieMenuItem> {
    val session = editor.session
    val scope = rememberCoroutineScope()
    return buildList {
        add(NessieMenuItem(session.docs("action.details"), NessieIconName.Info) { writing.details = true })
        add(NessieMenuItem(session.docs("action.nameVersion"), NessieIconName.History) { writing.naming = true })
        if (editor.page.canPublish) {
            add(NessieMenuItem(session.docs("action.publish"), NessieIconName.Rocket) {
                scope.launch { editor.publish() }
            })
        }
    }
}

/**
 * A document being written: the state of the save, its title and one row per line.
 *
 * A host that draws its own [title] gets the quiet editor: it keeps [docsEditorActions] in its bar,
 * and a line shows its menu while it is the chosen one.
 */
@Composable
internal fun DocsEditorContent(
    editor: DocsEditorSession, done: () -> Unit,
    writing: DocsWriting = remember(editor) { DocsWriting() }, title: (@Composable () -> Unit)? = null,
) {
    val session = editor.session
    val view = LocalView.current
    val closed by rememberUpdatedState(done)

    DisposableEffect(editor) {
        val lifecycle = view.findViewTreeLifecycleOwner()?.lifecycle
        val observer = LifecycleEventObserver { _, event -> if (event == Lifecycle.Event.ON_PAUSE) editor.flush() }
        lifecycle?.addObserver(observer)
        onDispose {
            lifecycle?.removeObserver(observer)
            editor.leave()
        }
    }
    LaunchedEffect(editor.beaten) { if (editor.beaten) closed() }

    NessiePageMargin {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            NessieSaveStatus(editor.state, Modifier.weight(1f), onRetry = { editor.flush() })
            if (title == null) NessieMoreButton(listOf(docsEditorActions(editor, writing)))
        }
    }
    NessiePageMargin {
        if (title != null) {
            title()
        } else {
            NessieFormField(session.docs("field.title"), isRequired = true) {
                NessieTextField(editor.title, { editor.rename(it) }, session.docs("field.titlePlaceholder"))
            }
        }
    }
    editor.message?.let { NessiePageMargin { NessieNotice(it, tone = NessieTone.Warning) } }
    val markdown = editor.markdown
    if (markdown != null) {
        // A Markdown body is edited as its own text, as on the web.
        NessiePageMargin {
            NessieFormField(session.docs("field.markdownSource")) {
                NessieTextArea(markdown, { editor.write(it) }, "", minLines = 16, maxLines = 10_000)
            }
        }
    } else {
        NessiePageMargin {
            Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(NessieSpace.s8)) {
                for (line in editor.blocks.docsLines) {
                    key(line.path) {
                        DocsEditorLineView(editor, line, writing, isQuiet = title != null)
                    }
                }
                NessieLink(
                    session.docs("line.addBelow"), { writing.kinds = DocsKindChoice(emptyList(), turning = false) },
                    icon = NessieIconName.Plus,
                )
                NessieLink(
                    session.docs("line.addPicture"),
                    { writing.inserting = DocsInsertion.Picture(writing.selected ?: emptyList()) },
                    icon = NessieIconName.Image,
                )
            }
        }
    }

    DocsKindSheet(editor, writing.kinds, close = { writing.kinds = null }, select = { writing.selected = it })
    DocsLinkSheet(editor, writing)
    DocsInsertSheets(editor, writing)
    DocsDetailsSheet(editor, writing.details, close = { writing.details = false })
    DocsVersionSheet(editor, writing.naming, close = { writing.naming = false })
}
