package works.nessie.chat

import android.app.Activity
import android.content.Context
import android.content.ContextWrapper
import android.net.Uri
import android.text.format.Formatter
import androidx.compose.foundation.draganddrop.dragAndDropTarget
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.draganddrop.DragAndDropEvent
import androidx.compose.ui.draganddrop.DragAndDropTarget
import androidx.compose.ui.draganddrop.toAndroidDragEvent
import androidx.compose.ui.platform.LocalContext
import works.nessie.ui.*

/**
 * How much of the organization's storage is used, as the web's Documents strip says it, so that a person sees a
 * quota coming before an upload is refused. Draws nothing until the server has said.
 */
@Composable
internal fun DocsStorageRow(session: PageSession) {
    val context = LocalContext.current
    val read = readPage("docs-storage", 0) {
        session.get("/api/v1/knowledge/storage-usage?scopeType=organization")
    }
    if (read.accessLost) return
    val used = read.value?.text("usedBytes")?.toLongOrNull() ?: return
    val limit = read.value?.text("limitBytes")?.toLongOrNull()
    val value = listOfNotNull(used, limit).joinToString(" / ") { Formatter.formatShortFileSize(context, it) }
    val near = limit != null && limit > 0 && used.toDouble() / limit >= 0.9
    NessieSection {
        NessieValueRow(session.docs("storage.used"), value, tone = NessieTone.Danger.takeIf { near })
    }
}

private fun Context.activity(): Activity? =
    generateSequence(this) { (it as? ContextWrapper)?.baseContext }.filterIsInstance<Activity>().firstOrNull()

/** Files dragged in from another app. A null [receive] takes nothing: this person may not add here. */
@Composable
internal fun docsFileDrop(receive: ((List<Uri>) -> Unit)?): Modifier {
    if (receive == null) return Modifier
    val context = LocalContext.current
    val received by rememberUpdatedState(receive)
    val target = remember(context) {
        object : DragAndDropTarget {
            override fun onDrop(event: DragAndDropEvent): Boolean {
                val drag = event.toAndroidDragEvent()
                val clip = drag.clipData ?: return false
                // A dragged row of this app carries text, not a file.
                val files = (0 until clip.itemCount).mapNotNull { clip.getItemAt(it).uri }
                if (files.isEmpty()) return false
                // Without the grant another app's file cannot be read.
                context.activity()?.requestDragAndDropPermissions(drag) ?: return false
                received(files)
                return true
            }
        }
    }
    return Modifier.dragAndDropTarget(shouldStartDragAndDrop = { true }, target = target)
}
