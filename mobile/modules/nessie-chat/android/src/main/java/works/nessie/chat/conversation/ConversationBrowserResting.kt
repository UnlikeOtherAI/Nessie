package works.nessie.chat

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.util.Base64
import androidx.compose.foundation.Image
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import org.json.JSONObject
import works.nessie.ui.*

/** Where a stopped browser was left: the picture of the chosen tab, its title, address and when it was seen.
 * A browser that never ran shows the default start page it will open on. Pressing the picture opens it. */
@Composable
internal fun BrowserResting(session: PageSession, rest: JSONObject, open: (() -> Unit)?) {
    val copy = session.copy
    val tabs = rest.rows("tabs")
    var chosen by remember { mutableStateOf("") }
    val tab = tabs.firstOrNull { it.id == chosen } ?: tabs.firstOrNull()
    fun name(item: JSONObject) = item.text("title").ifEmpty {
        android.net.Uri.parse(item.text("url")).host ?: copy("Tab")
    }
    if (tabs.size > 1) {
        NessieText(copy("Remembered tabs"), role = NessieTextRole.Footnote, color = NessieColorRole.InkMuted)
        NessieChipStrip(contentPadding = PaddingValues()) {
            tabs.forEach { item ->
                NessieChip(name(item), isSelected = item.id == tab?.id, onClick = { chosen = item.id })
            }
        }
    }
    val context = LocalContext.current
    val shot = tab?.text("screenshotDataUrl").orEmpty()
    // The bundled picture is of the default start page only.
    val start = tabs.isEmpty() && rest.text("startPage") == "https://www.google.com"
    val picture = remember(shot, start) {
        if (shot.contains(',')) browserShot(shot) else if (start) runCatching {
            context.assets.open("browser/start-page-google.png").use { BitmapFactory.decodeStream(it) }
        }.getOrNull() else null
    }
    picture?.let {
        Image(
            it.asImageBitmap(), copy("Open browser"),
            Modifier.fillMaxWidth().aspectRatio(1.6f).clipToBounds()
                .clickable(enabled = open != null) { open?.invoke() },
            contentScale = ContentScale.Crop, alignment = Alignment.TopCenter,
        )
    }
    tab?.let {
        val seen = it.text("capturedAt").takeIf(String::isNotEmpty)?.let { at -> copy("Seen %@", copy.date(at)) }
        NessieListRow(name(it), subtitle = it.text("url"), meta = seen)
    }
}

private fun browserShot(dataUrl: String): Bitmap? {
    val bytes = runCatching { Base64.decode(dataUrl.substringAfter(','), Base64.DEFAULT) }.getOrNull() ?: return null
    return BitmapFactory.decodeByteArray(bytes, 0, bytes.size)
}
