package works.nessie.chat

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.Uri
import android.util.Base64
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.InputStream
import java.net.HttpURLConnection
import java.net.URL
import java.util.Locale
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject

private const val assetLimit = 25 * 1024 * 1024
private const val previewMediaLimit = 12 * 1024 * 1024
private val stockName = Regex("[a-z]+/[a-z]+-[0-9]+")
private val snapshotPath = Regex("/api/newsletter/assets/[A-Za-z0-9._-]+")
private val socialIcon = Regex("""<img src="https://assets\.invalid(/newsletter-social/[a-z-]+/[a-z0-9-]+\.png)"""")
private val pngHeader = byteArrayOf(-119, 80, 78, 71, 13, 10, 26, 10)

private val previewFamily = Regex("[A-Za-z0-9][A-Za-z0-9 -]{0,99}")
private val fontFace = Regex("""@font-face\s*\{([^{}]+)\}""")
private val fontWeight = Regex("""font-weight:\s*([1-9]00)\s*;""")
private val fontPath = Regex("""src:\s*url\(([a-z0-9-]+/[a-z0-9-]+\.woff2)\)""")
private val fontRanges = Regex("""unicode-range:\s*([Uu0-9a-fA-F+,? -]+);""")

internal suspend fun newsletterPreviewArtwork(html: String, style: JSONObject, admin: String): String {
    val paths = socialIcon.findAll(html).map { it.groupValues[1] }.toSet()
    var embedded = html
    for (path in paths) {
        val bytes = readPublicPreviewAsset(admin, path, 64 * 1024) ?: continue
        if (bytes.size < pngHeader.size || !bytes.copyOf(pngHeader.size).contentEquals(pngHeader)) continue
        val data = Base64.encodeToString(bytes, Base64.NO_WRAP)
        embedded = embedded.replace(
            "<img src=\"https://assets.invalid$path\"",
            "<img src=\"data:image/png;base64,$data\"",
        )
    }
    val fonts = listOf(style.text("fontFamily"), style.text("headingFontFamily"))
        .distinct().filter(previewFamily::matches)
    val inlineFonts = buildString {
        for (family in fonts) append(newsletterPreviewFont(admin, family))
    }
    val head = embedded.indexOf("</head>")
    return if (inlineFonts.isEmpty() || head < 0) embedded
    else embedded.replaceRange(head, head, "<style>$inlineFonts</style>")
}

private suspend fun newsletterPreviewFont(admin: String, family: String): String {
    val slug = family.lowercase(Locale.ROOT).replace(Regex("[^a-z0-9]+"), "-")
    val root = "/newsletter-fonts/"
    val css = readPublicPreviewAsset(admin, "$root$slug.css", 64 * 1024)?.toString(Charsets.UTF_8).orEmpty()
    val files = mutableMapOf<String, String>()
    return buildString {
        for (face in fontFace.findAll(css).take(16)) {
            val rule = face.groupValues[1]
            val weight = fontWeight.find(rule)?.groupValues?.get(1) ?: continue
            val path = fontPath.find(rule)?.groupValues?.get(1)?.takeIf { it.startsWith("$slug/") } ?: continue
            val ranges = fontRanges.find(rule)?.groupValues?.get(1) ?: continue
            if (path !in files) {
                val bytes = readPublicPreviewAsset(admin, root + path, 512 * 1024) ?: continue
                if (bytes.size < 4 || String(bytes, 0, 4, Charsets.US_ASCII) != "wOF2") continue
                files[path] = Base64.encodeToString(bytes, Base64.NO_WRAP)
            }
            val font = files.getValue(path)
            append("@font-face{font-family:'$family';font-weight:$weight;font-style:normal;")
            append("unicode-range:$ranges;src:url(data:font/woff2;base64,$font) format('woff2')}")
        }
    }
}

internal suspend fun newsletterPreviewAssets(
    session: PageSession, document: JSONObject, pages: List<JSONObject>, sent: JSONObject?,
): JSONObject {
    val pictureIds = sortedSetOf<String>()
    val stockIds = sortedSetOf<String>()
    var usesLogo = false
    fun collect(node: Any?) {
        when (node) {
            is JSONObject -> {
                usesLogo = usesLogo || node.text("type") == "Logo"
                node.text("pictureId").takeIf(::newsletterAssetId)?.let(pictureIds::add)
                node.text("stockId").takeIf(stockName::matches)?.let(stockIds::add)
                node.keys().forEach { collect(node.opt(it)) }
            }
            is JSONArray -> repeat(node.length()) { collect(node.opt(it)) }
        }
    }
    collect(document)
    val pictures = JSONObject()
    val stock = JSONObject()
    var remaining = previewMediaLimit
    suspend fun embed(bytes: ByteArray?, target: JSONObject, key: String, transparent: Boolean = false) {
        val image = bytes?.let { withContext(Dispatchers.Default) { previewThumbnail(it, transparent) } } ?: return
        if (image.size > remaining) return
        remaining -= image.size
        val mime = if (transparent) "png" else "jpeg"
        target.put(key, "data:image/$mime;base64," + Base64.encodeToString(image, Base64.NO_WRAP))
    }
    for (id in pictureIds) {
        if (remaining == 0) break
        val path = if (sent != null) {
            val stored = Uri.parse(sent.obj("pictures").text(id)).path
            stored?.takeIf(snapshotPath::matches)
        } else {
            val page = pages.firstOrNull { it.id == id }
            val version = page?.obj("latestVersion")?.id.orEmpty()
            if (newsletterAssetId(version)) "/api/v1/knowledge/pages/$id/versions/$version/download" else null
        }
        if (path != null) embed(readPrivatePreviewAsset(session, path), pictures, id, transparent = true)
    }
    for (id in stockIds) {
        if (remaining == 0) break
        embed(readPublicPreviewAsset(session.route.adminOrigin, "/newsletter-stock/$id.jpg", assetLimit), stock, id)
    }
    val assets = JSONObject().put("pictures", pictures).put("stock", stock).put("logoUrl", JSONObject.NULL)
    if (usesLogo && remaining > 0) {
        val path = if (sent == null) "/api/v1/identity/team/avatar"
        else Uri.parse(sent.text("logoUrl")).path?.takeIf(snapshotPath::matches)
        if (path != null) embed(readPrivatePreviewAsset(session, path), assets, "logoUrl", transparent = true)
    }
    return assets
}

private fun newsletterAssetId(value: String): Boolean =
    runCatching { java.util.UUID.fromString(value).toString().equals(value, ignoreCase = true) }.getOrDefault(false)

private suspend fun readPrivatePreviewAsset(session: PageSession, path: String): ByteArray? = optionalPreviewAsset {
    val uri = Uri.parse(session.download(path, "newsletter-image", assetLimit.toLong()))
    val file = File(requireNotNull(uri.path))
    withContext(Dispatchers.IO) {
        try { file.readBytes() } finally { file.delete() }
    }
}

private suspend fun readPublicPreviewAsset(origin: String, path: String, limit: Int): ByteArray? = optionalPreviewAsset {
    withContext(Dispatchers.IO) {
        val base = URL(origin)
        require(base.protocol in setOf("https", "http") && base.userInfo == null)
        val connection = URL(base, path).openConnection() as HttpURLConnection
        try {
            connection.instanceFollowRedirects = false
            connection.connectTimeout = 5_000
            connection.readTimeout = 5_000
            if (connection.responseCode != 200) null else connection.inputStream.use { readPreviewBytes(it, limit) }
        } finally {
            connection.disconnect()
        }
    }
}

private suspend fun <T> optionalPreviewAsset(read: suspend () -> T): T? = try {
    read()
} catch (cancelled: CancellationException) {
    throw cancelled
} catch (_: Exception) {
    null
}

private fun readPreviewBytes(input: InputStream, limit: Int): ByteArray {
    val output = ByteArrayOutputStream()
    val buffer = ByteArray(16_384)
    while (true) {
        val count = input.read(buffer)
        if (count == -1) return output.toByteArray()
        require(output.size() + count <= limit)
        output.write(buffer, 0, count)
    }
}

private fun previewThumbnail(bytes: ByteArray, transparent: Boolean): ByteArray? {
    val options = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    BitmapFactory.decodeByteArray(bytes, 0, bytes.size, options)
    val edge = maxOf(options.outWidth, options.outHeight)
    if (edge <= 0) return null
    options.inJustDecodeBounds = false
    options.inSampleSize = Integer.highestOneBit((edge / 720).coerceAtLeast(1))
    val bitmap = BitmapFactory.decodeByteArray(bytes, 0, bytes.size, options) ?: return null
    return try {
        val format = if (transparent) Bitmap.CompressFormat.PNG else Bitmap.CompressFormat.JPEG
        ByteArrayOutputStream().use { if (bitmap.compress(format, 80, it)) it.toByteArray() else null }
    } finally {
        bitmap.recycle()
    }
}
