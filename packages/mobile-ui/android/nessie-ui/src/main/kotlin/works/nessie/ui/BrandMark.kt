package works.nessie.ui

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.graphics.takeOrElse
import androidx.compose.ui.graphics.vector.PathParser
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.role
import androidx.compose.ui.unit.Dp

/** One layer of a mark: a path that is filled, stroked, or both. `ink` takes the colour the caller gives. */
internal class NessieMarkLayer(
    val path: String,
    val fill: String? = null,
    val stroke: String? = null,
    val width: Float = 0f,
    val opacity: Float = 1f,
)

/**
 * A service's, network's or maker's own mark, drawn from path data the library holds. With [tint] the whole
 * mark takes that colour; without it each part keeps its own, and the parts that have none are muted ink.
 * Give it a [label] where no name is printed beside it.
 */
@Composable
fun NessieBrandMark(
    name: NessieMarkName,
    modifier: Modifier = Modifier,
    size: NessieIconSize = NessieIconSize.Md,
    tint: Color = Color.Unspecified,
    label: String? = null,
) = NessieBrandMark(name, size.dp, modifier, tint, label)

/** The mark at an exact size, where it stands in a line of text and has to match its letters. */
@Composable
fun NessieBrandMark(
    name: NessieMarkName,
    points: Dp,
    modifier: Modifier = Modifier,
    tint: Color = Color.Unspecified,
    label: String? = null,
) {
    val ink = LocalNessiePalette.current.inkMuted
    val layers = remember(name) { name.layers.map { it to PathParser().parsePathString(it.path).toPath() } }
    Canvas(
        modifier.size(points).clearAndSetSemantics {
            if (label != null) {
                contentDescription = label
                role = Role.Image
            }
        },
    ) {
        val (x, y, width, height) = name.box.toList()
        val fit = minOf(this.size.width / width, this.size.height / height)
        val left = (this.size.width - width * fit) / 2 - x * fit
        val top = (this.size.height - height * fit) / 2 - y * fit
        translate(left, top) {
            scale(fit, fit, pivot = Offset.Zero) {
                for ((layer, path) in layers) {
                    layer.fill?.let { drawPath(path, tint.takeOrElse { NessieColor.css(it) ?: ink }, alpha = layer.opacity) }
                    layer.stroke?.let {
                        drawPath(
                            path,
                            tint.takeOrElse { NessieColor.css(it) ?: ink },
                            alpha = layer.opacity,
                            style = Stroke(width = layer.width, cap = StrokeCap.Round, join = StrokeJoin.Round),
                        )
                    }
                }
            }
        }
    }
}
