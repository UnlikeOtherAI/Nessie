package works.nessie.chat

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import works.nessie.ui.NessieFeedback
import works.nessie.ui.NessieIcon
import works.nessie.ui.NessieIconName
import works.nessie.ui.NessiePressable

/** One line of a menu. One with [items] opens them in its place. */
internal class T3MenuItem(
    val label: String, val detail: String = "", val icon: NessieIconName? = null, val selected: Boolean = false,
    val enabled: Boolean = true, val danger: Boolean = false, val items: List<T3MenuItem> = emptyList(),
    val action: () -> Unit = {},
)

/** The list that floats beside what was pressed, in T3's colours. */
@Composable
internal fun T3Popover(open: Boolean, items: List<T3MenuItem>, close: () -> Unit) {
    var inside by remember(open) { mutableStateOf<T3MenuItem?>(null) }
    DropdownMenu(open, close, Modifier.widthIn(min = 200.dp, max = 320.dp), shape = RoundedCornerShape(16.dp),
        containerColor = T3Ink.Card.color, tonalElevation = 0.dp, border = BorderStroke(1.dp, T3Ink.Border.color)) {
        for (item in inside?.items ?: items) {
            val ink = if (item.danger) T3Ink.Danger else T3Ink.Foreground
            val icon = when {
                item.selected -> NessieIconName.Check
                item.items.isNotEmpty() -> NessieIconName.ChevronRight
                else -> item.icon
            }
            DropdownMenuItem(
                text = {
                    Column(Modifier.alpha(if (item.enabled) 1f else 0.45f)) {
                        T3Text(item.label, size = T3Size.Body, ink = ink)
                        if (item.detail.isNotEmpty()) T3Text(item.detail, size = T3Size.Small, ink = T3Ink.Muted)
                    }
                },
                onClick = {
                    if (item.items.isNotEmpty()) inside = item else {
                        close()
                        item.action()
                    }
                },
                modifier = Modifier.semantics { if (item.selected) selected = true },
                trailingIcon = icon?.let { { NessieIcon(it, 18.dp, (if (item.danger) ink else T3Ink.Muted).color) } },
                enabled = item.enabled,
            )
        }
    }
}

/** A menu opened by pressing [content]. [label] is its spoken name. */
@Composable
internal fun T3Menu(
    items: List<T3MenuItem>, label: String, modifier: Modifier = Modifier, enabled: Boolean = true,
    content: @Composable () -> Unit,
) {
    var open by remember { mutableStateOf(false) }
    Box(modifier) {
        NessiePressable({ open = true }, feedback = NessieFeedback.Fade, enabled = enabled, label = label) { content() }
        T3Popover(open, items) { open = false }
    }
}
