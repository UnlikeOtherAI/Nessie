package works.nessie.chat

import android.graphics.BitmapFactory
import android.util.Base64
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withPermit
import okhttp3.CookieJar
import okhttp3.OkHttpClient
import okhttp3.Request

// Public images never use a page grant, the app cookie jar or a redirect.
// Mail must explicitly opt into network fetches for each message.
private val downloads = Semaphore(3)
private val publicImagesDelegate = lazy {
    OkHttpClient.Builder().cookieJar(CookieJar.NO_COOKIES)
        .connectionPool(okhttp3.ConnectionPool(2, 30, TimeUnit.SECONDS))
        .followRedirects(false).followSslRedirects(false).retryOnConnectionFailure(false)
        .callTimeout(12, TimeUnit.SECONDS).build()
}
private val publicImages by publicImagesDelegate

internal fun evictReadingImageConnections() {
    if (publicImagesDelegate.isInitialized()) publicImages.connectionPool.evictAll()
}

private fun imageBytes(url: String): ByteArray? {
    if (cardExternalUrl(url) == null) return null
    val request = Request.Builder().url(url).header("Accept", "image/*").build()
    return publicImages.newCall(request).execute().use { response ->
        val body = response.body ?: return null
        if (response.code != 200 || body.contentType()?.type != "image" || body.contentLength() > 5_000_000) return null
        val source = body.source()
        if (source.request(5_000_001L)) return null
        source.readByteArray()
    }
}

internal suspend fun readingImage(raw: String, allowRemote: Boolean, edge: Int): ImageBitmap? =
    withContext(Dispatchers.IO) {
        downloads.withPermit {
            try {
                val bytes = when {
                    raw.startsWith("data:image/") && ";base64," in raw && raw.length <= 7_000_000 ->
                        Base64.decode(raw.substringAfter(";base64,"), Base64.DEFAULT)
                    allowRemote -> imageBytes(raw)
                    else -> null
                } ?: return@withPermit null
                val options = BitmapFactory.Options().apply { inJustDecodeBounds = true }
                BitmapFactory.decodeByteArray(bytes, 0, bytes.size, options)
                if (options.outWidth !in 1..8192 || options.outHeight !in 1..8192) return@withPermit null
                options.inJustDecodeBounds = false
                options.inSampleSize = 1
                while (maxOf(options.outWidth, options.outHeight) / options.inSampleSize > edge) options.inSampleSize *= 2
                BitmapFactory.decodeByteArray(bytes, 0, bytes.size, options)?.asImageBitmap()
            } catch (_: java.io.IOException) { null }
            catch (_: IllegalArgumentException) { null }
        }
    }
