package works.nessie.chat

import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.platform.LocalContext
import kotlinx.coroutines.CancellationException
import org.json.JSONObject
import works.nessie.ui.*

private fun JSONObject.stored(base: String): Boolean {
    val path = text("downloadUrl")
    return id.isNotEmpty() && text("name").isNotEmpty() && text("contentType").isNotEmpty() &&
        (path.startsWith("/api/attachments/") || path.startsWith("$base/"))
}

/** The order a message shows its files in: pictures, videos, voice messages, then the rest. */
internal fun inboxFileOrder(type: String): Int = when {
    type.startsWith("image/") -> 0
    type.startsWith("video/") -> 1
    type.startsWith("audio/") -> 2
    else -> 3
}

/** What a message carried (`CommsMessageAttachments`): pictures drawn in the timeline, videos and voice
 * messages that play there, every other file as a pill, and a word about files Nessie does not hold. */
@Composable
internal fun InboxFiles(
    session: PageSession, base: String, message: JSONObject, provider: String, actions: PageActions,
    canManage: Boolean, saveFile: (String, String) -> Unit,
) {
    val files = message.rows("attachments")
    val stored = files.filter { it.stored(base) }.sortedBy { inboxFileOrder(it.attachmentContentType()) }
    for (file in stored) key(file.id) {
        val type = file.attachmentContentType()
        val path = file.text("downloadUrl")
        val thumbnail = file.text("thumbnailUrl")
        if (type.startsWith("image/")) InboxPicture(session, thumbnail.ifEmpty { path }, file.text("name"))
        // A voice message is read at once, so its length shows; a video only when somebody plays it.
        PageAttachment(session, actions, file.text("name"), path, type, saveFile,
            sizeBytes = file.optLong("sizeBytes", -1),
            player = MediaInline(eager = type.startsWith("audio/"), posterPath = thumbnail))
    }
    val labels = files.filterNot { it.stored(base) }
    if (labels.isEmpty()) return
    for (label in labels) NessiePill(session.inbox("attachments." + label.text("kind")))
    val pending = labels.any { it.text("fetch") == "pending" }
    val failed = labels.any { it.text("fetch") == "failed" }
    if (pending) InboxCaption(session.inbox("attachments.fetching"))
    if (failed) {
        InboxCaption(session.inbox("attachments.failed"))
        if (canManage) PageButton(session.inbox("attachments.retry"), actions.busy == null) {
            actions.submit("attachments", session.inbox("reader.actionError")) {
                session.post("/api/v1/comms/messages/${segment(message.id)}/attachments/retry", JSONObject())
                actions.refresh()
            }
        }
    }
    if (!pending && !failed && provider in setOf("facebook", "instagram")) {
        InboxCaption(session.inbox("attachments.openToView", "provider" to session.inbox("providers.$provider")))
    }
}

@Composable
internal fun InboxCaption(text: String) {
    NessieText(text, role = NessieTextRole.Caption, color = NessieColorRole.InkMuted)
}

@Composable
private fun InboxPicture(session: PageSession, path: String, name: String) {
    val cache = LocalContext.current.cacheDir
    var failed by remember(path) { mutableStateOf(false) }
    val image by produceState<androidx.compose.ui.graphics.ImageBitmap?>(null, path) {
        value = try { session.attachmentImage(path, cache).asImageBitmap() }
        catch (cancelled: CancellationException) { throw cancelled }
        catch (_: Exception) { failed = true; null }
    }
    if (failed) return
    val shown = image
    val ratio = if (shown == null) 4f / 3f else (shown.width.toFloat() / shown.height).coerceIn(0.6f, 2.5f)
    NessieAttachmentPreview(name, shown, session.copy("Loading…"), Modifier.fillMaxWidth().aspectRatio(ratio))
}
