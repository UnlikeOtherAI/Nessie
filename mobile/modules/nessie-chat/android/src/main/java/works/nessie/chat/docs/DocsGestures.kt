package works.nessie.chat

import android.content.ClipData
import android.content.ClipDescription
import androidx.compose.foundation.draganddrop.dragAndDropSource
import androidx.compose.foundation.draganddrop.dragAndDropTarget
import androidx.compose.foundation.focusable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.draganddrop.DragAndDropEvent
import androidx.compose.ui.draganddrop.DragAndDropTarget
import androidx.compose.ui.draganddrop.DragAndDropTransferData
import androidx.compose.ui.draganddrop.mimeTypes
import androidx.compose.ui.draganddrop.toAndroidDragEvent
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.input.key.*

private const val DOCS_DRAG = "nessie-docs-page"

/** Dragging a row onto a folder, with the system's own drag and drop. */
@Composable
internal fun docsRowDrag(page: DocsPage, writable: Boolean, drop: (String) -> Unit): Modifier {
    if (!writable) return Modifier
    val received by rememberUpdatedState(drop)
    val target = remember(page.id) {
        object : DragAndDropTarget {
            override fun onDrop(event: DragAndDropEvent): Boolean {
                val data = event.toAndroidDragEvent().clipData ?: return false
                if (data.description.label?.toString() != DOCS_DRAG) return false
                val id = data.getItemAt(0).text?.toString() ?: return false
                if (id == page.id) return false
                received(id)
                return true
            }
        }
    }
    val source = Modifier.dragAndDropSource { _ -> DragAndDropTransferData(ClipData.newPlainText(DOCS_DRAG, page.id)) }
    if (!page.isFolder) return source
    return source.dragAndDropTarget(
        shouldStartDragAndDrop = { ClipDescription.MIMETYPE_TEXT_PLAIN in it.mimeTypes() }, target = target,
    )
}

/** The folder browser's hardware-keyboard shortcuts, as the web's finder. A null action leaves its key alone. */
internal class DocsKeys(
    val selectAll: (() -> Unit)?,
    val open: (() -> Unit)?,
    val info: (() -> Unit)?,
    val rename: (() -> Unit)?,
    val delete: (() -> Unit)?,
    val newFolder: (() -> Unit)?,
    val clear: (() -> Unit)?,
) {
    fun action(event: KeyEvent): (() -> Unit)? {
        val command = event.isCtrlPressed || event.isMetaPressed
        return when {
            !command && !event.isAltPressed && event.isShiftPressed && event.key == Key.N -> newFolder
            command && event.key == Key.A -> selectAll
            command && event.key == Key.I -> info
            event.key == Key.Enter -> open
            event.key == Key.F2 -> rename
            event.key == Key.Delete || event.key == Key.Backspace -> delete
            event.key == Key.Escape -> clear
            else -> null
        }
    }
}

/** Hears the keys a focused field did not take. */
@Composable
internal fun DocsKeyboard(keys: DocsKeys, modifier: Modifier = Modifier, content: @Composable () -> Unit) {
    val focus = remember { FocusRequester() }
    LaunchedEffect(Unit) { focus.requestFocus() }
    Box(
        modifier.fillMaxSize().focusRequester(focus).onKeyEvent { event ->
            val action = keys.action(event).takeIf { event.type == KeyEventType.KeyDown }
            action?.invoke()
            action != null
        }.focusable(),
    ) { content() }
}
