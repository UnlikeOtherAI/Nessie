package works.nessie.chat

import android.graphics.Typeface
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontFamily
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

private val sampleFile = Regex("""https://fonts\.gstatic\.com/[^)\s]+""")

private fun readSample(address: String, limit: Int): ByteArray? {
    val connection = URL(address).openConnection() as HttpURLConnection
    return try {
        // A client Google does not know is answered with TrueType, which Android and CoreText both read.
        connection.setRequestProperty("User-Agent", "Nessie")
        connection.connectTimeout = 15_000
        connection.readTimeout = 15_000
        if (connection.responseCode != HttpURLConnection.HTTP_OK) return null
        connection.inputStream.use { it.readBytes() }.takeIf { it.size in 1..limit }
    } finally {
        connection.disconnect()
    }
}

/**
 * A family's own name drawn in the family, as the web's picker does it: Google is asked for just the letters of
 * the name. Null until it is read, and when it cannot be: the name is then drawn in the app's own type.
 */
@Composable
internal fun rememberNewsletterFontSample(family: String): FontFamily? {
    val cache = LocalContext.current.cacheDir
    var sample by remember(family) { mutableStateOf<FontFamily?>(null) }
    LaunchedEffect(family) {
        sample = withContext(Dispatchers.IO) {
            try {
                val directory = File(cache, "newsletter-font-samples").apply { mkdirs() }
                val kept = File(directory, family.lowercase().replace(Regex("[^a-z0-9]+"), "-") + ".ttf")
                if (!kept.exists()) {
                    val name = URLEncoder.encode(family, "UTF-8")
                    val sheet = readSample("https://fonts.googleapis.com/css2?family=$name&text=$name", 64 * 1024)
                    val file = sheet?.let { sampleFile.find(it.toString(Charsets.UTF_8))?.value }
                    val bytes = file?.let { readSample(it, 512 * 1024) } ?: return@withContext null
                    kept.writeBytes(bytes)
                }
                FontFamily(Typeface.createFromFile(kept))
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: Exception) {
                null
            }
        }
    }
    return sample
}
