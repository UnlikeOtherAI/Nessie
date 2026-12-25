package works.nessie.chat

import android.graphics.Bitmap
import android.graphics.ImageDecoder
import android.net.Uri
import android.os.Build
import android.util.LruCache
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.InputStream
import java.net.HttpURLConnection
import java.net.URL
import java.nio.ByteBuffer
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.sync.withPermit
import kotlinx.coroutines.withContext
import org.json.JSONObject

private const val pictureLimit = 25 * 1024 * 1024
private const val pictureMarkLimit = 64 * 1024
private const val pictureMemory = 48 * 1024 * 1024
private val stockName = Regex("[a-z]+/[a-z]+-[0-9]+")
private val markName = Regex("[a-z-]+/[a-z0-9-]+")
private val snapshotPath = Regex("/api/newsletter/assets/[A-Za-z0-9._-]+")
private val pngHeader = byteArrayOf(-119, 80, 78, 71, 13, 10, 26, 10)

/** The longest side, in pixels. `Full`: an email across a tablet. `Small`: a drawing of one in a list. */
internal enum class NewsletterPictureSize(val edge: Int) { Full(1200), Small(320) }

/** One for a newsletter page and the grant it was opened with: another person or team starts with nothing. */
internal val LocalNewsletterPictures = staticCompositionLocalOf { NewsletterPictures() }

/**
 * The pictures an email's drawing asks for, by the names `emailCanvas` gives them. The team's own come from its
 * Documents with the reader's own access; Nessie's artwork is read without it.
 */
internal class NewsletterPictures {
    /** Where a picture is read. A team's `path` is read as the person; an open one from the web app's own files. */
    private data class Place(val path: String, val isOpen: Boolean = false, val isMark: Boolean = false)

    private val memory = object : LruCache<String, ImageBitmap>(pictureMemory) {
        override fun sizeOf(key: String, value: ImageBitmap): Int = value.width * value.height * 4
    }

    // One reader for each picture, however many drawings on the screen want it, and a few at a time.
    private val readers = ConcurrentHashMap<String, Mutex>()
    private val permits = Semaphore(4)
    private val opening = Mutex()
    private var settings: JSONObject? = null
    private var files: List<JSONObject>? = null

    /** The team has no logo: every email drawn for it has its name instead. */
    var hasNoLogo by mutableStateOf(false)
        private set

    /**
     * Hands over each picture as it arrives; null is one that cannot be had now. `listed` is the team's folder where
     * the page has read it; without it the folder is read here, once.
     */
    suspend fun read(
        session: PageSession, sources: List<String>, size: NewsletterPictureSize, sent: JSONObject?,
        listed: List<JSONObject>? = null, each: (String, ImageBitmap?) -> Unit,
    ) = coroutineScope {
        for (source in sources) launch { each(source, picture(session, source, size, sent, listed)) }
    }

    /** A grid tile's picture, by the same names; null when it cannot be read. */
    suspend fun tile(session: PageSession, source: String, listed: List<JSONObject>?): ImageBitmap? =
        picture(session, source, NewsletterPictureSize.Small, null, listed)

    /** What the footer of an email not sent yet says about its sender. */
    suspend fun postalAddress(session: PageSession): String =
        opening.withLock { settings(session).text("postalAddress") }

    private suspend fun picture(
        session: PageSession, source: String, size: NewsletterPictureSize,
        sent: JSONObject?, listed: List<JSONObject>?,
    ): ImageBitmap? = try {
        val isTeamLogo = source == "logo" && sent == null
        place(session, source, size, sent, listed)?.let { place ->
            val name = place.path + "@" + size.edge
            readers.getOrPut(name) { Mutex() }.withLock {
                memory[name] ?: if (isTeamLogo && hasNoLogo) null else try {
                    permits.withPermit { fetch(session, place, size.edge) }?.also { memory.put(name, it) }
                } catch (missing: PageFailure) {
                    if (isTeamLogo && missing.code == "HTTP_404") hasNoLogo = true
                    null
                }
            }
        }
    } catch (cancelled: CancellationException) {
        throw cancelled
    } catch (_: Exception) {
        null
    }

    private suspend fun place(
        session: PageSession, source: String, size: NewsletterPictureSize,
        sent: JSONObject?, listed: List<JSONObject>?,
    ): Place? {
        val name = source.substringAfter(':')
        return when (source.substringBefore(':')) {
            "logo" -> if (sent == null) Place("/api/v1/identity/team/avatar") else snapshot(sent.text("logoUrl"))
            "stock" -> name.takeIf(stockName::matches)?.let {
                val file = if (size == NewsletterPictureSize.Small) it.replace("/", "/thumb/") else it
                Place("/newsletter-stock/$file.jpg", isOpen = true)
            }
            "social" -> name.takeIf(markName::matches)?.let {
                Place("/newsletter-social/$it.png", isOpen = true, isMark = true)
            }
            "picture" -> when {
                !isUuid(name) -> null
                sent != null -> snapshot(sent.obj("pictures").text(name))
                else -> (listed ?: teamFiles(session)).firstOrNull { it.id == name }?.obj("latestVersion")?.id
                    ?.takeIf(::isUuid)?.let { Place("/api/v1/knowledge/pages/$name/versions/$it/download") }
            }
            else -> null
        }
    }

    /** What a sent email shows was copied when it went out. */
    private fun snapshot(address: String): Place? =
        Uri.parse(address).path?.takeIf(snapshotPath::matches)?.let { Place(it) }

    private fun isUuid(value: String): Boolean =
        runCatching { UUID.fromString(value).toString().equals(value, ignoreCase = true) }.getOrDefault(false)

    private suspend fun settings(session: PageSession): JSONObject =
        settings ?: session.get("$newsletterApi/settings").also { settings = it }

    private suspend fun teamFiles(session: PageSession): List<JSONObject> = opening.withLock {
        files ?: run {
            val folder = settings(session).obj("picturesFolder")
            val space = segment(folder.text("spaceId"))
            val found = if (space.isEmpty()) emptyList() else
                newsletterFolderFiles(session, space, folder.text("pageId"))
            found.also { files = it }
        }
    }

    private suspend fun fetch(session: PageSession, place: Place, edge: Int): ImageBitmap? {
        val bytes = when {
            !place.isOpen -> readTeamPicture(session, place.path)
            place.isMark -> readOpenPicture(session.route.adminOrigin, place.path, pictureMarkLimit)
            else -> readOpenPicture(session.route.adminOrigin, place.path, pictureLimit)
        } ?: return null
        if (place.isMark && !bytes.take(pngHeader.size).toByteArray().contentEquals(pngHeader)) return null
        return withContext(Dispatchers.Default) { newsletterBitmap(bytes, edge).asImageBitmap() }
    }
}

/** One of Nessie's stock pictures, for a web page of the team that shows it. Null when it cannot be had now. */
internal suspend fun stockPicture(session: PageSession, name: String): ImageBitmap? {
    if (!stockName.matches(name)) return null
    return try {
        readOpenPicture(session.route.adminOrigin, "/newsletter-stock/$name.jpg", pictureLimit)?.let {
            withContext(Dispatchers.Default) { newsletterBitmap(it, NewsletterPictureSize.Full.edge).asImageBitmap() }
        }
    } catch (cancelled: CancellationException) {
        throw cancelled
    } catch (_: Exception) {
        null
    }
}

private suspend fun readTeamPicture(session: PageSession, path: String): ByteArray {
    val uri = Uri.parse(session.download(path, "newsletter-image", pictureLimit.toLong()))
    val file = File(requireNotNull(uri.path))
    return withContext(Dispatchers.IO) {
        try { file.readBytes() } finally { file.delete() }
    }
}

/** For what anybody may read: it carries no credential and follows no redirect. */
private suspend fun readOpenPicture(origin: String, path: String, limit: Int): ByteArray? =
    withContext(Dispatchers.IO) {
        val base = URL(origin)
        require(base.protocol in setOf("https", "http") && base.userInfo == null)
        val connection = URL(base, path).openConnection() as HttpURLConnection
        try {
            connection.instanceFollowRedirects = false
            connection.connectTimeout = 5_000
            connection.readTimeout = 5_000
            if (connection.responseCode != 200) null else connection.inputStream.use { readPictureBytes(it, limit) }
        } finally {
            connection.disconnect()
        }
    }

private fun readPictureBytes(input: InputStream, limit: Int): ByteArray {
    val output = ByteArrayOutputStream()
    val buffer = ByteArray(16_384)
    while (true) {
        val count = input.read(buffer)
        if (count == -1) return output.toByteArray()
        require(output.size() + count <= limit)
        output.write(buffer, 0, count)
    }
}

/** The way up it was taken, no longer than `edge`. Throws when the bytes are not a picture this phone can read. */
private fun newsletterBitmap(bytes: ByteArray, edge: Int): Bitmap {
    fun fitted(length: Int, longest: Int) = (length.toLong() * edge / longest).toInt().coerceAtLeast(1)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
        return ImageDecoder.decodeBitmap(ImageDecoder.createSource(ByteBuffer.wrap(bytes))) { decoder, info, _ ->
            decoder.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
            val (width, height) = info.size.width to info.size.height
            val longest = maxOf(width, height)
            if (longest > edge) decoder.setTargetSize(fitted(width, longest), fitted(height, longest))
        }
    }
    val photo = decodeAdminPhoto(bytes)
    val longest = maxOf(photo.width, photo.height)
    if (longest <= edge) return photo
    return Bitmap.createScaledBitmap(photo, fitted(photo.width, longest), fitted(photo.height, longest), true)
}
