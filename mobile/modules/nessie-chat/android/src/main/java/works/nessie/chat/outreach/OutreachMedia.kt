package works.nessie.chat

import android.content.ContentResolver
import android.content.Context
import android.graphics.Bitmap
import android.media.MediaMetadataRetriever
import android.net.Uri
import android.os.Build
import android.provider.OpenableColumns
import java.io.File
import java.util.UUID
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONObject

/** The pictures every mail program shows. */
internal val outreachMimes = arrayOf("image/png", "image/jpeg", "image/gif", "image/webp")
internal const val PICTURE_LIMIT = 10L * 1024 * 1024
internal const val VIDEO_LIMIT = 32L * 1024 * 1024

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

/** The Markdown a picture, a video or a document is written as in an email. */
internal object OutreachMarkup {
    fun escaped(source: String) = buildString {
        for (char in source) {
            if (char in "\\`*_[]<>") append('\\')
            append(if (char.isISOControl()) ' ' else char)
        }
    }

    fun link(label: String, href: String) = "[${escaped(label)}](<$href>)"

    fun picture(attachment: String, alt: String, href: String = "", play: Boolean = false): String {
        val image = "![${escaped(alt)}](/api/attachments/${UUID.fromString(attachment)}"
        return if (href.isEmpty()) "$image)" else "[$image${if (play) "#play" else ""})](<$href>)"
    }

    fun added(markup: String, words: String) =
        listOf(words.trimEnd(), markup).filter(String::isNotEmpty).joinToString("\n\n")
}

internal fun outreachMediaLink(target: String): Boolean = runCatching {
    val url = java.net.URI(target)
    url.scheme?.lowercase() in setOf("https", "http") && !url.host.isNullOrEmpty() &&
        url.userInfo == null && target.none { it.isWhitespace() || it.isISOControl() || it in "<>\\" }
}.getOrDefault(false)

internal suspend fun videoStill(context: Context, uri: Uri): Bitmap = withContext(Dispatchers.IO) {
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
        if (Build.VERSION.SDK_INT >= 27)
            requireNotNull(video.getScaledFrameAtTime(time, MediaMetadataRetriever.OPTION_CLOSEST_SYNC, w, h))
        else {
            require(width.toLong() * height <= 9_000_000)
            Bitmap.createScaledBitmap(requireNotNull(video.getFrameAtTime(time)), w, h, true)
        }
    } finally { video.release() }
}

internal suspend fun PageSession.uploadJpeg(folder: File, name: String, picture: Bitmap): String =
    withContext(Dispatchers.IO) {
        val file = File.createTempFile("still-", ".jpg", folder)
        try {
            file.outputStream().use { check(picture.compress(Bitmap.CompressFormat.JPEG, 85, it)) }
            require(file.length() in 1..PICTURE_LIMIT)
            upload(Uri.fromFile(file).toString(), name, "image/jpeg").id
        } finally { file.delete() }
    }

/** Uploads a picture from the phone. One that mail programs do not show, or that is too big to send,
 * becomes a JPEG. */
internal suspend fun PageSession.uploadPicture(context: Context, uri: Uri): JSONObject {
    val file = try { clientsImageFile(context.contentResolver, uri, PICTURE_LIMIT) }
        catch (cancelled: CancellationException) { throw cancelled }
        catch (_: RuntimeException) { null }
    if (file != null) return JSONObject()
        .put("id", upload(uri.toString(), file.name, file.mime).id).put("name", file.name)
    val name = "picture.jpg"
    return JSONObject().put("id", uploadJpeg(context.cacheDir, name, decodePicture(context.contentResolver, uri)))
        .put("name", name)
}
