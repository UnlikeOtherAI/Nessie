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

/** A document being written: the state of the save, its title and one row per line. */
@Composable
internal fun DocsEditorContent(editor: DocsEditorSession, done: () -> Unit) {
    val session = editor.session
    val scope = rememberCoroutineScope()
    val view = LocalView.current
    val writing = remember(editor) { DocsWriting() }
    var details by remember(editor) { mutableStateOf(false) }
    var naming by remember(editor) { mutableStateOf(false) }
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

    val actions = buildList {
        add(NessieMenuItem(session.docs("action.details"), NessieIconName.Info) { details = true })
        add(NessieMenuItem(session.docs("action.nameVersion"), NessieIconName.History) { naming = true })
        if (editor.page.canPublish) {
            add(NessieMenuItem(session.docs("action.publish"), NessieIconName.Rocket) {
                scope.launch { editor.publish() }
            })
        }
    }
    NessiePageMargin {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            NessieSaveStatus(editor.state, Modifier.weight(1f), onRetry = { editor.flush() })
            NessieMoreButton(listOf(actions))
        }
    }
    NessiePageMargin {
        NessieFormField(session.docs("field.title"), isRequired = true) {
            NessieTextField(editor.title, { editor.rename(it) }, session.docs("field.titlePlaceholder"))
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
                        DocsEditorLineView(editor, line, writing)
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
    DocsDetailsSheet(editor, details, close = { details = false })
    DocsVersionSheet(editor, naming, close = { naming = false })
}
