package works.nessie.chat

import android.content.ContentResolver
import android.net.Uri
import android.graphics.Bitmap
import android.media.MediaMetadataRetriever
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.painter.BitmapPainter
import works.nessie.ui.*
import java.io.File
import org.json.JSONObject
import kotlinx.coroutines.CancellationException
import android.provider.OpenableColumns
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.util.UUID

private val outreachMimes = arrayOf("image/png", "image/jpeg", "image/gif", "image/webp")

internal data class ClientsImageFile(val name: String, val mime: String)

internal suspend fun clientsImageFile(resolver: ContentResolver, uri: Uri, limit: Long): ClientsImageFile =
    withContext(Dispatchers.IO) {
        require(uri.scheme == "content")
        val mime = requireNotNull(resolver.getType(uri))
        require(mime in outreachMimes)
        resolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE), null, null, null)?.use {
            require(it.moveToFirst() && !it.isNull(0) && !it.isNull(1))
            val size = it.getLong(1)
            require(size in 1..limit)
            ClientsImageFile(it.getString(0), mime)
        } ?: error("Document details missing")
    }

private fun mediaLabel(source: String) = buildString {
    for (char in source) {
        if (char in "\\`*_[]<>") append('\\')
        append(if (char.isISOControl()) ' ' else char)
    }
}

internal fun outreachMediaLink(target: String): Boolean = runCatching {
    val url = java.net.URI(target)
    url.scheme?.lowercase() in setOf("https", "http") && !url.host.isNullOrEmpty() &&
        url.userInfo == null && target.none { it.isWhitespace() || it.isISOControl() || it in "<>\\" }
}.getOrDefault(false)

private fun mediaImage(id: String, label: String, video: String = ""): String {
    val image = "![${mediaLabel(label)}](/api/attachments/${UUID.fromString(id)}"
    if (video.isEmpty()) return "$image)"
    return "[$image#play)](<$video>)"
}

private suspend fun videoStill(context: android.content.Context, uri: Uri): Bitmap = withContext(Dispatchers.IO) {
    val video = MediaMetadataRetriever()
    try {
        video.setDataSource(context, uri)
        val duration = video.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)?.toLongOrNull() ?: 0L
        val time = minOf(duration / 2, 1000L) * 1000L
        val width = video.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_WIDTH)?.toIntOrNull() ?: 0
        val height = video.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_HEIGHT)?.toIntOrNull() ?: 0
        require(width > 0 && height > 0)
        val scale = minOf(1.0, 1200.0 / maxOf(width, height))
        val w = maxOf(1, (width * scale).toInt())
        val h = maxOf(1, (height * scale).toInt())
        if (android.os.Build.VERSION.SDK_INT >= 27)
            requireNotNull(video.getScaledFrameAtTime(time, MediaMetadataRetriever.OPTION_CLOSEST_SYNC, w, h))
        else {
            require(width.toLong() * height <= 9_000_000)
            Bitmap.createScaledBitmap(requireNotNull(video.getFrameAtTime(time)), w, h, true)
        }
    } finally { video.release() }
}

private suspend fun PageSession.uploadCover(folder: File, frame: Bitmap): String = withContext(Dispatchers.IO) {
    val file = File.createTempFile("still-", ".jpg", folder)
    try {
        file.outputStream().use { check(frame.compress(Bitmap.CompressFormat.JPEG, 90, it)) }
        upload(Uri.fromFile(file).toString(), "video-preview.jpg", "image/jpeg").id
    } finally { file.delete() }
}

@Composable
internal fun OutreachEmailMedia(session: PageSession, actions: PageActions, append: (String) -> Unit) {
    fun label(key: String) = outreachCopy(session, key)
    val context = LocalContext.current
    val insert by rememberUpdatedState(append)
    var kind by remember { mutableStateOf("") }
    var link by remember(kind) { mutableStateOf("") }
    var document by remember(kind) { mutableStateOf<JSONObject?>(null) }
    var pickerOpen by remember { mutableStateOf(false) }
    val page = document
    val target = if (page == null) link.trim() else
        "/documents/${segment(page.text("spaceId"))}/${segment(page.id)}"
    val name = page?.clientMarketingLabel() ?: label("m.video")
    var cover by remember(target, kind) { mutableStateOf<Bitmap?>(null) }
    var fallback by remember(target, kind) { mutableStateOf(false) }
    val video = kind == "video"
    val idle = actions.busy == null
    fun finish(value: String) { insert(value); kind = "" }
    val picker = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        if (uri != null) actions.submit("attach", label("m.pictureFormat")) {
            if (video && context.contentResolver.getType(uri)?.startsWith("video/") == true) {
                cover = videoStill(context, uri)
            } else {
                val file = clientsImageFile(context.contentResolver, uri, 10L * 1024 * 1024)
                val result = session.upload(uri.toString(), file.name, file.mime)
                finish(mediaImage(result.id, if (video) name else file.name, if (video) target else ""))
            }
        }
    }
    NessieChipStrip {
        for (type in listOf("picture", "video", "document", "link")) {
            NessieChip(label(if (type == "link") "f.link" else "m.$type"), isSelected = type == kind,
                onClick = { if (idle) kind = if (kind == type) "" else type })
        }
    }
    if (kind.isEmpty()) return
    if (kind == "link" || video && page == null) {
        ClientMarketingField(label(if (video) "m.videoLink" else "f.linkUrl"), link, { if (idle) link = it })
    }
    if (kind == "link") {
        PageButton(label("m.insert"), idle && outreachMediaLink(target)) {
            finish("[${mediaLabel(target)}](<$target>)")
        }
        return
    }
    if (kind == "picture") PageButton(label("m.fromComputer"), idle) { picker.launch(outreachMimes) }
    PageButton(label("m.fromDocuments"), idle) { pickerOpen = true }
    if (pickerOpen) MailDocuments(session, { pickerOpen = false }, selectLabel = label("m.add"),
        include = { row -> when (kind) {
            "picture" -> row.text("mime") in outreachMimes
            "video" -> row.text("mime").startsWith("video/")
            else -> true
        } }, onPicked = { row, _ -> document = row })
    if (page != null) NessieAttachmentPill(name, onRemove = if (idle) ({ document = null }) else null)
    fun attachment(limit: Long): String {
        requireNotNull(page)
        require(page.optLong("sizeBytes") in 1..limit)
        val version = if (page.optBoolean("publishedReadOnly")) "publishedVersion" else "latestVersion"
        return UUID.fromString(page.obj(version).text("attachmentId")).toString()
    }
    if (!video && page != null) {
        PageButton(label("m.add"), idle) {
            actions.submit("document", label("m.pictureFormat")) {
                finish(if (kind == "picture") mediaImage(attachment(10L * 1024 * 1024), name)
                    else "[${mediaLabel(name)}]($target)")
            }
        }
    } else if (video) {
        val frame = cover
        if (frame != null) NessieAvatar(name, image = BitmapPainter(frame.asImageBitmap()),
            shape = NessieAvatarShape.Tile, size = NessieAvatarSize.Xxl)
        if (fallback && frame == null) {
            PageNote(label("m.noVideoPicture"))
            PageButton(label("chooseCover"), idle) { picker.launch(outreachMimes + "video/*") }
            PageButton(label("m.changeVideo"), idle) { document = null; fallback = false }
        } else PageButton(label("m.insertVideo"), idle && (page != null || outreachMediaLink(target))) {
            actions.submit("video", label("m.pictureFormat")) {
                if (frame != null) finish(mediaImage(session.uploadCover(context.cacheDir, frame), name, target))
                else try {
                    if (page != null) {
                        val id = attachment(32L * 1024 * 1024)
                        val file = Uri.parse(session.download("/api/attachments/$id", "video.mp4", 32L * 1024 * 1024))
                        try { cover = videoStill(context, file) }
                        finally { file.path?.let { File(it).delete() } }
                    } else {
                        val result = session.post("$clientMarketingApi/email-media/link-preview",
                            JSONObject().put("url", target))
                        finish(mediaImage(result.text("attachmentId"), result.text("title").ifBlank { name }, target))
                    }
                } catch (cancelled: CancellationException) { throw cancelled }
                catch (_: Exception) { fallback = true }
            }
        }
    }
}
