package works.nessie.ui

import androidx.compose.foundation.Image
import androidx.compose.foundation.gestures.detectTransformGestures
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale

/** Displays one local, decoded image or PDF page. The caller owns loading and access. */
@Composable
fun NessieAttachmentPreview(
    title: String,
    image: ImageBitmap?,
    loadingLabel: String,
    modifier: Modifier = Modifier,
    error: String? = null,
    onRetry: (() -> Unit)? = null,
    page: Int = 1,
    pageCount: Int = 1,
    onPageChange: (Int) -> Unit = {},
) {
    Column(modifier) {
        Box(Modifier.weight(1f).clipToBounds(), contentAlignment = Alignment.Center) {
            when {
                error != null -> NessieErrorState(error, onRetry = onRetry)
                image == null -> NessieSpinner(label = loadingLabel)
                else -> AttachmentImage(title, image)
            }
        }
        NessiePager(page, page < pageCount, { onPageChange(page - 1) }, { onPageChange(page + 1) },
            pageCount = pageCount)
    }
}

@Composable
private fun AttachmentImage(title: String, image: ImageBitmap) {
    var scale by remember(image) { mutableFloatStateOf(1f) }
    var offset by remember(image) { mutableStateOf(Offset.Zero) }
    Image(
        bitmap = image,
        contentDescription = title,
        contentScale = ContentScale.Fit,
        modifier = Modifier.fillMaxSize().pointerInput(image) {
            detectTransformGestures { _, pan, zoom, _ ->
                scale = (scale * zoom).coerceIn(1f, 5f)
                val horizontal = size.width * (scale - 1f) / 2
                val vertical = size.height * (scale - 1f) / 2
                offset = Offset(
                    (offset.x + pan.x).coerceIn(-horizontal, horizontal),
                    (offset.y + pan.y).coerceIn(-vertical, vertical),
                )
            }
        }.graphicsLayer {
            scaleX = scale
            scaleY = scale
            translationX = offset.x
            translationY = offset.y
        },
    )
}
