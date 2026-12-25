package works.nessie.chat

import androidx.compose.runtime.*
import works.nessie.ui.NessieListRow
import works.nessie.ui.NessieRowAccessory
import works.nessie.ui.NessieRowLeading
import works.nessie.ui.NessieSheet

internal data class LeadingOption<T>(
    val value: T, val name: String, val leading: NessieRowLeading, val detail: String? = null,
)

/** A choice whose options each have a mark: the row shows the chosen one, the sheet lists them all. */
@Composable
internal fun <T> LeadingPicker(
    title: String, value: T, options: List<LeadingOption<T>>, enabled: Boolean = true, onPick: (T) -> Unit,
) {
    var picking by remember { mutableStateOf(false) }
    val current = options.firstOrNull { it.value == value }
    NessieListRow(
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
