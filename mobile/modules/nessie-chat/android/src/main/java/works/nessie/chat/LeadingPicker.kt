package works.nessie.chat

import androidx.compose.runtime.*
import androidx.compose.foundation.layout.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import works.nessie.ui.*

internal data class LeadingOption<T>(
    val value: T, val name: String, val leading: NessieRowLeading, val detail: String? = null,
)

/** A choice whose options each have a mark: the row shows the chosen one, the sheet lists them all. */
@Composable
internal fun <T> LeadingPicker(
    title: String, value: T, options: List<LeadingOption<T>>, enabled: Boolean = true,
    compact: Boolean = false, onPick: (T) -> Unit,
) {
    var picking by remember { mutableStateOf(false) }
    val current = options.firstOrNull { it.value == value }
    if (compact && current != null) {
        val name = current.detail ?: current.name
        NessiePressable({ picking = true }, enabled = enabled, label = "$title, ${current.name}, $name") {
            Row(Modifier.heightIn(min = NessieSize.touchTarget), verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(NessieSpace.s6)) {
                when (val leading = current.leading) {
                    is NessieRowLeading.Mark -> NessieBrandMark(leading.name, size = NessieIconSize.Sm)
                    is NessieRowLeading.Icon -> NessieIcon(leading.name, size = NessieIconSize.Sm)
                    else -> Unit
                }
                NessieText(name, Modifier.weight(1f, fill = false), role = NessieTextRole.Footnote, maxLines = 1)
                if (enabled) NessieIcon(NessieIconName.ChevronDown, size = NessieIconSize.Sm)
            }
        }
    } else NessieListRow(
        title, subtitle = current?.let { devDetails(it.name, it.detail.orEmpty()) }, leading = current?.leading,
        accessory = NessieRowAccessory.Chevron.takeIf { enabled },
        onClick = if (enabled) ({ picking = true }) else null,
    )
    NessieSheet(title = title, isPresented = picking && enabled, onClose = { picking = false }) {
        options.forEach { option ->
            NessieListRow(
                option.name, subtitle = option.detail, leading = option.leading,
                accessory = NessieRowAccessory.Check.takeIf { option.value == value },
                isSelected = option.value == value,
                onClick = {
                    onPick(option.value)
                    picking = false
                },
            )
        }
    }
}
