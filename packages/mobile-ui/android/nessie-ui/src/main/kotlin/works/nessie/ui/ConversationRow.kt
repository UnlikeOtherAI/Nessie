package works.nessie.ui

import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics

/**
 * Opens one conversation. Supply a translated label for the source icon and for the current state.
 * `unreadLabel` is the translated phrase with the full count, even when the badge reads “99+”.
 */
@Composable
fun NessieConversationRow(
    title: String,
    modifier: Modifier = Modifier,
    preview: String? = null,
    time: String? = null,
    unreadCount: Int = 0,
    sourceIcon: NessieIconName? = null,
    sourceLabel: String? = null,
    isSelected: Boolean = false,
    runningLabel: String? = null,
    failedLabel: String? = null,
    unreadLabel: String? = null,
    onClick: () -> Unit,
) {
    val row = ConversationRowContent(
        title, preview, time, unreadCount, sourceIcon, sourceLabel, runningLabel, failedLabel, unreadLabel,
    )
    NessieListRow(
        title,
        modifier = modifier.semantics { contentDescription = row.spokenLabel },
        subtitle = row.subtitle,
        meta = time,
        leading = row.leading,
        accessory = if (unreadCount > 0) NessieRowAccessory.Badge(unreadCount) else null,
        isEmphasized = unreadCount > 0,
        isSelected = isSelected,
        onClick = onClick,
    )
}

internal class ConversationRowContent(
    title: String,
    preview: String?,
    time: String?,
    unreadCount: Int,
    sourceIcon: NessieIconName?,
    sourceLabel: String?,
    runningLabel: String?,
    failedLabel: String?,
    unreadLabel: String?,
) {
    private val source = sourceLabel?.takeIf { sourceIcon != null && it.isNotBlank() }
    private val state = runningLabel?.takeIf { it.isNotBlank() } ?: failedLabel
    private val count = if (unreadCount > 0) unreadLabel?.takeIf { it.isNotBlank() } ?: unreadCount.toString() else null
    val leading = sourceIcon?.takeIf { source != null }?.let { NessieRowLeading.Icon(it) }
    val subtitle = listOfNotNull(state, preview).filter { it.isNotBlank() }.joinToString(" · ").ifEmpty { null }
    val spokenLabel = listOfNotNull(title, source, state, preview, time, count)
        .filter { it.isNotBlank() }.joinToString(", ")
}
