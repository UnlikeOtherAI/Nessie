package works.nessie.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.sizeIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color

/**
 * One button of a `NessieFormatBar`. `isActive` says the words chosen, or the caret, already have this format. A
 * format with no icon is written out as its `title`: H2, H3.
 */
data class NessieFormatItem(
    val label: String,
    val icon: NessieIconName? = null,
    val title: String = "",
    val isActive: Boolean = false,
    val onClick: () -> Unit,
)

/**
 * A row of formatting buttons above the text they format. It scrolls sideways when it does not fit, and pressing one
 * leaves the caret where it is.
 */
@Composable
fun NessieFormatBar(items: List<NessieFormatItem>, modifier: Modifier = Modifier) {
    val palette = LocalNessiePalette.current
    Row(modifier.horizontalScroll(rememberScrollState())) {
        for (item in items) {
            val tint = if (item.isActive) palette.link else palette.ink
            NessiePressable(
                item.onClick,
                Modifier.sizeIn(minWidth = NessieSize.touchTarget, minHeight = NessieSize.touchTarget),
                feedback = NessieFeedback.Fade,
                label = item.label,
                isSelected = item.isActive,
                contentAlignment = Alignment.Center,
            ) {
                Box(
                    Modifier
                        .size(NessieSize.controlCompact)
                        .background(if (item.isActive) palette.accentSoft else Color.Transparent, CircleShape),
                    contentAlignment = Alignment.Center,
                ) {
                    if (item.icon != null) NessieIcon(item.icon, tint = tint)
                    else NessieText(item.title, role = NessieTextRole.BodyStrong, tint = tint)
                }
            }
        }
    }
}
