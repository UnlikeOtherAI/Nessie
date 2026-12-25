package works.nessie.chat

import androidx.compose.foundation.layout.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.graphics.BlendMode
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.CompositingStrategy
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.layout
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.dp
import works.nessie.ui.*

/**
 * A long older message folds to a fixed height with "Show all", as on the web. A message drawn whole, the
 * newest, stays whole while it is on screen even once somebody writes after it.
 */
@Composable
internal fun ConversationFoldingText(session: PageSession, older: Boolean, content: @Composable () -> Unit) {
    var height by remember { mutableIntStateOf(0) }
    var expanded by remember { mutableStateOf(false) }
    val shownWhole = remember { !older }
    // Only text clearly taller than the folded height is worth folding.
    val foldable = older && !shownWhole && height > with(LocalDensity.current) { 400.dp.roundToPx() }
    val collapsed = foldable && !expanded
    Column(
        Modifier
            .graphicsLayer(compositingStrategy = CompositingStrategy.Offscreen)
            .drawWithContent {
                drawContent()
                if (collapsed) drawRect(
                    Brush.verticalGradient(0.55f to Color.Black, 1f to Color.Transparent),
                    blendMode = BlendMode.DstIn,
                )
            }
            .clipToBounds()
            .layout { measurable, constraints ->
                val placed = measurable.measure(constraints.copy(maxHeight = Constraints.Infinity))
                val shown = if (collapsed) minOf(placed.height, 240.dp.roundToPx()) else placed.height
                layout(placed.width, shown) { placed.place(0, 0) }
            }
            .onSizeChanged { height = it.height },
    ) { content() }
    if (foldable) {
        NessieLink(session.copy(if (expanded) "Show less" else "Show all"), { expanded = !expanded })
    }
}
