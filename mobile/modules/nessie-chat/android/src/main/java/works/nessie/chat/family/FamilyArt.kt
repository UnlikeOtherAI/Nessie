package works.nessie.chat

import android.content.Context
import android.graphics.BitmapFactory
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.painter.BitmapPainter
import androidx.compose.ui.graphics.painter.Painter
import androidx.compose.ui.platform.LocalContext
import java.io.IOException

/**
 * The family's own pictures, shipped with the app (`admin/public/family`) so none is fetched: the
 * helpers' portraits, the portraits a person may take as their picture and the mark.
 */
internal object FamilyArt {
    val avatars: List<String> = (1..12).map { "family-avatar-%02d".format(java.util.Locale.ROOT, it) }

    fun bytes(context: Context, name: String): ByteArray? = try {
        context.assets.open("family/$name.webp").use { it.readBytes() }
    } catch (_: IOException) {
        null
    }
}

@Composable
internal fun familyArt(name: String): Painter? {
    val context = LocalContext.current
    return remember(name) {
        FamilyArt.bytes(context, name)?.let { bytes ->
            BitmapFactory.decodeByteArray(bytes, 0, bytes.size)?.let { BitmapPainter(it.asImageBitmap()) }
        }
    }
}

/** A helper's portrait, for Nessie or one of the family's own helpers. */
@Composable
internal fun familyHelperArt(key: String?): Painter? = key?.let { familyArt("family-helper-$it") }
