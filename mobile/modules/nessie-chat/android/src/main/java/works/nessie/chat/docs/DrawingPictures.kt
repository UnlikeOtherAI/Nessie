package works.nessie.chat

import android.graphics.BitmapFactory
import android.util.Base64
import androidx.compose.runtime.*
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import works.nessie.ui.*

/** Pictures of a page made elsewhere. */
internal object DrawingPictures {
    /** A picture wider or higher than this is read smaller: no phone shows more of it. */
    private const val MOST = 2_048

    fun decoded(bytes: ByteArray): ImageBitmap? {
        val size = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeByteArray(bytes, 0, bytes.size, size)
        if (size.outWidth <= 0 || size.outHeight <= 0) return null
        var step = 1
        while (size.outWidth / step > MOST || size.outHeight / step > MOST) step *= 2
        val options = BitmapFactory.Options().apply { inSampleSize = step }
        return BitmapFactory.decodeByteArray(bytes, 0, bytes.size, options)?.asImageBitmap()
    }

    /** The picture that a `data:` address holds. */
    fun written(address: String): ImageBitmap? {
        val bytes = try {
            Base64.decode(address.substringAfter(',', ""), Base64.DEFAULT)
        } catch (_: IllegalArgumentException) {
            return null
        }
        return decoded(bytes)
    }
}

/** The pictures written into the page itself: their name is a `data:` address. */
@Composable
internal fun rememberWrittenPictures(document: NessieDrawnDocument?): Map<String, ImageBitmap> {
    val keys = document?.pictures.orEmpty().filter { it.startsWith("data:") }
    val pictures by produceState(emptyMap<String, ImageBitmap>(), keys) {
        val missing = keys - value.keys
        val read = withContext(Dispatchers.Default) {
            missing.mapNotNull { key -> DrawingPictures.written(key)?.let { key to it } }
        }
        value = value.filterKeys { it in keys } + read
    }
    return pictures
}
