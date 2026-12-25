package works.nessie.chat

import androidx.compose.foundation.layout.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import works.nessie.ui.*

/** The width a slide is laid out at before it is scaled to the width there is. Text, shapes and all scale with it. */
private val officeBoard = 800.dp

/** The slide as it is laid out, or the box a group lays its own children out in. */
private class OfficeBox(val width: Dp, val height: Dp)

/** Puts a shape where its frame says, in the box it is laid out in. */
private fun Modifier.officeAt(box: OfficeBox, frame: OfficeFrame): Modifier = absoluteOffset {
    IntOffset((box.width * frame.left.toFloat()).roundToPx(), (box.height * frame.top.toFloat()).roundToPx())
}

/**
 * A slide on a surface of its own proportions, scaled to the width there is. It keeps the colours of the document
 * on its own paper, whatever the theme, and its text can be selected.
 */
@Composable
internal fun OfficeBoardView(slide: OfficeSlide, label: String, session: PageSession, modifier: Modifier = Modifier) {
    val paper = remember(slide.ink) { OfficePaper(officeColor(slide.ink), null) }
    val ratio = (slide.width.toDouble() / slide.height).toFloat().coerceIn(0.25f, 4f)
    val height = officeBoard / ratio
    val laidOut = with(LocalDensity.current) { officeBoard.toPx() }
    Column(modifier.fillMaxWidth()) {
        BoxWithConstraints(
            Modifier.fillMaxWidth().aspectRatio(ratio).clipToBounds().semantics { contentDescription = label },
        ) {
            val scale = if (constraints.hasBoundedWidth && constraints.maxWidth > 0) {
                constraints.maxWidth / laidOut
            } else 1f
            // Laid out past the view and held at its corner: a size that does not fit would be centred instead.
            Box(
                Modifier.wrapContentSize(Alignment.TopStart, unbounded = true).size(officeBoard, height).graphicsLayer {
                    scaleX = scale
                    scaleY = scale
                    transformOrigin = TransformOrigin(0f, 0f)
                },
            ) {
                OfficeBackdropView(slide.backdrop, Modifier.fillMaxSize())
                val box = OfficeBox(officeBoard, height)
                for (shape in slide.shapes) {
                    if (shape !is OfficeShape.Item || shape.frame != null) OfficeShapeView(shape, box, paper, session)
                }
            }
        }
        // What has no place of its own is read under the slide, at the size of the page.
        val loose = slide.shapes.filterIsInstance<OfficeShape.Item>().filter { it.frame == null }
        if (loose.isNotEmpty()) {
            Column(
                Modifier.fillMaxWidth().padding(top = NessieSpace.s8),
                verticalArrangement = Arrangement.spacedBy(NessieSpace.s4),
            ) {
                for (item in loose) OfficeStackView(item.blocks, paper, session)
            }
        }
    }
}

@Composable
private fun OfficeBackdropView(backdrop: OfficeBackdrop, modifier: Modifier = Modifier) {
    val image = (backdrop as? OfficeBackdrop.Picture)?.image
    val decoded by produceState<ImageBitmap?>(null, image) {
        if (image != null) value = withContext(Dispatchers.IO) { officePicture(image.bytes) }
    }
    Box(modifier.officeBackdrop(backdrop, decoded))
}

/**
 * A shape where the document puts it. Its fill is behind what it says, and what it says is never cut off at the
 * shape's edge: a label may run past an arrow. A group turns as a whole, and its children use the group's frame.
 */
@Composable
private fun OfficeShapeView(shape: OfficeShape, box: OfficeBox, paper: OfficePaper, session: PageSession) {
    when (shape) {
        is OfficeShape.Group -> {
            val width = box.width * shape.frame.width.toFloat()
            val height = box.height * (shape.frame.height ?: 0.0).toFloat()
            Box(Modifier.officeAt(box, shape.frame).size(width, height).officeTurn(shape.turn)) {
                val inner = OfficeBox(width, height)
                for (child in shape.children) OfficeShapeView(child, inner, paper, session)
            }
        }
        is OfficeShape.Item -> {
            val frame = shape.frame ?: return
            val width = box.width * frame.width.toFloat()
            val height = frame.height?.let { box.height * it.toFloat() }
            val sized = if (height == null) Modifier.width(width) else Modifier.size(width, height)
            // The shape's box may be shorter than what it says; the text is not cut off at the box's edge.
            val place = Modifier.officeAt(box, frame).then(sized)
                .wrapContentHeight(align = Alignment.Top, unbounded = true)
            Box(place) {
                val shot = shape.blocks.singleOrNull() as? OfficeBlock.Picture
                if (shot != null) {
                    // A picture shape shows its picture as large as its frame allows.
                    val fill = if (height == null) {
                        Modifier.aspectRatio(shot.image.width.toFloat() / shot.image.height)
                    } else Modifier.height(height)
                    OfficeShotView(shot, session, Modifier.fillMaxWidth().then(fill), fitted = true)
                } else {
                    shape.coat?.let { coat ->
                        Box(Modifier.size(width, checkNotNull(height)).officeTurn(shape.turn).officeCoat(coat))
                    }
                    OfficeStackView(shape.blocks, paper, session, Modifier.fillMaxWidth())
                }
            }
        }
    }
}
