package works.nessie.ui

import android.util.LruCache
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.wrapContentHeight
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.layer.drawLayer
import androidx.compose.ui.graphics.rememberGraphicsLayer
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.role
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.DpSize
import androidx.compose.ui.unit.IntSize

/**
 * A small drawing of an email for a list or a chooser: the canvas at its wide size, from the top, as much as fits.
 * It is drawn once for a `key` and size and kept in memory, so a long list scrolls as pictures do.
 *
 * A null `page` is one still being read. Give the page when its pictures are there: a drawing is not redone for
 * them. Without a `label` a screen reader passes over it: the row beside it says what it is.
 */
@Composable
fun NessieEmailThumbnail(
    page: NessieEmailPage?,
    key: String,
    size: DpSize,
    modifier: Modifier = Modifier,
    pictures: Map<String, ImageBitmap> = emptyMap(),
    label: String? = null,
) {
    val palette = LocalNessiePalette.current
    val shape = RoundedCornerShape(NessieRadius.md)
    val name = thumbnailName(key, size, LocalDensity.current)
    var drawn by remember(name) { mutableStateOf(EmailThumbnails.kept(name)) }
    Box(
        modifier.size(size).clip(shape).background(palette.surfaceSunken)
            .border(NessieSize.borderWidth, palette.border, shape)
            .clearAndSetSemantics {
                if (label != null) {
                    contentDescription = label
                    role = Role.Image
                }
            },
    ) {
        val image = drawn
        if (image != null) {
            Image(image, null, Modifier.matchParentSize(), contentScale = ContentScale.FillBounds)
        } else if (page != null) {
            EmailDrawnOnce(page, name, size, pictures) { drawn = it }
        }
    }
}

/** Whether this drawing is still in memory: then it shows without its page, which the host need not read again. */
fun nessieEmailThumbnailIsKept(key: String, size: DpSize, density: Density): Boolean =
    EmailThumbnails.kept(thumbnailName(key, size, density)) != null

private fun thumbnailName(key: String, size: DpSize, density: Density): String =
    "$key|${size.width.value}x${size.height.value}@${density.density}"

/** Shows the email itself for the moment it takes to make a picture of it. */
@Composable
private fun EmailDrawnOnce(
    page: NessieEmailPage,
    name: String,
    size: DpSize,
    pictures: Map<String, ImageBitmap>,
    onDrawn: (ImageBitmap) -> Unit,
) {
    val layer = rememberGraphicsLayer()
    Box(
        Modifier.size(size).clipToBounds()
            .drawWithContent {
                layer.record { this@drawWithContent.drawContent() }
                drawLayer(layer)
            }
            .background(emailColor(page.background)),
        Alignment.TopCenter,
    ) {
        EmailPage(
            page, NessieEmailWidth.Wide, emailScale(size.width.value, page.reach(NessieEmailWidth.Wide)),
            LocalDensity.current, pictures, Modifier.wrapContentHeight(Alignment.Top, unbounded = true),
        )
    }
    LaunchedEffect(name) {
        // The first frame after it was laid out has put it in the layer.
        do { withFrameNanos {} } while (layer.size == IntSize.Zero)
        val image = layer.toImageBitmap()
        EmailThumbnails.keep(name, image)
        onDrawn(image)
    }
}

private const val MEMORY_BYTES = 48 * 1024 * 1024
private const val PIXEL_BYTES = 4

private object EmailThumbnails {
    private val memory = object : LruCache<String, ImageBitmap>(MEMORY_BYTES) {
        override fun sizeOf(key: String, value: ImageBitmap): Int = value.width * value.height * PIXEL_BYTES
    }

    fun kept(name: String): ImageBitmap? = memory[name]

    fun keep(name: String, image: ImageBitmap) {
        memory.put(name, image)
    }
}
