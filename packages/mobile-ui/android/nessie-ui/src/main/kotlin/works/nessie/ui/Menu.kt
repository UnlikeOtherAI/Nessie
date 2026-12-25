package works.nessie.ui

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.sizeIn
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.MenuDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp

/** One choice in a menu. `isSelected` marks the current choice of a menu that picks one of several. */
class NessieMenuItem(
    val title: String,
    val icon: NessieIconName? = null,
    val destructive: Boolean = false,
    val enabled: Boolean = true,
    val isSelected: Boolean = false,
    val id: String? = null,
    val onClick: () -> Unit,
)

private val menuWidth = 240.dp

/** Internal: the floating list a menu or a select opens next to the thing that was pressed. */
@Composable
internal fun NessieMenuPopover(isOpen: Boolean, sections: List<List<NessieMenuItem>>, onClose: () -> Unit) {
    val palette = LocalNessiePalette.current
    val page = LocalDensity.current
    DropdownMenu(
        expanded = isOpen,
        onDismissRequest = onClose,
        modifier = Modifier.widthIn(min = menuWidth),
        shape = RoundedCornerShape(look.cardRadius),
        containerColor = palette.surface,
        tonalElevation = NessieSpace.s0,
        shadowElevation = NessieElevation.Floating.dp,
        border = BorderStroke(NessieSize.borderWidth, palette.border),
    ) {
        sections.forEachIndexed { index, items ->
            if (index > 0) NessieDivider()
            for (item in items) {
                val tint = if (item.destructive) palette.dangerText else palette.ink
                val icon = if (item.isSelected) NessieIconName.Check else item.icon
                DropdownMenuItem(
                    text = { PageText(page) { NessieText(item.title, tint = tint) } },
                    onClick = {
                        onClose()
                        item.onClick()
                    },
                    modifier = Modifier.semantics { if (item.isSelected) selected = true },
                    trailingIcon = icon?.let { { NessieIcon(it, tint = tint) } },
                    enabled = item.enabled,
                    colors = MenuDefaults.itemColors(
                        textColor = tint,
                        trailingIconColor = tint,
                        disabledTextColor = tint.copy(alpha = NessieOpacity.disabled),
                        disabledTrailingIconColor = tint.copy(alpha = NessieOpacity.disabled),
                    ),
                )
            }
        }
    }
}

/**
 * A menu opened from any label. Sections are separated by a rule; destructive items go last.
 * `label` is the spoken name of the thing that opens the menu.
 */
@Composable
fun NessieMenu(
    sections: List<List<NessieMenuItem>>,
    label: String,
    modifier: Modifier = Modifier,
    content: @Composable () -> Unit,
) {
    var isOpen by remember { mutableStateOf(false) }
    Box(modifier) {
        NessiePressable({ isOpen = true }, feedback = NessieFeedback.Fade, label = label) { content() }
        NessieMenuPopover(isOpen, sections) { isOpen = false }
    }
}

/** The “More” button of a bar or a row: the actions that did not fit. */
@Composable
fun NessieMoreButton(sections: List<List<NessieMenuItem>>, modifier: Modifier = Modifier) {
    NessieMenu(sections, LocalNessieStrings.current.more, modifier) {
        Box(
            Modifier.sizeIn(minWidth = NessieSize.touchTarget, minHeight = NessieSize.touchTarget),
            contentAlignment = Alignment.Center,
        ) {
            NessieIcon(NessieIconName.More, size = NessieIconSize.Lg)
        }
    }
}
