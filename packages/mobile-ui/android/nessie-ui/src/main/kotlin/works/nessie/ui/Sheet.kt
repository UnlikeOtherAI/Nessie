package works.nessie.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.ModalBottomSheetProperties
import androidx.compose.material3.SheetValue
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/** How long a page has to take a hidden sheet off the screen before the sheet comes back. */
private const val SHEET_RETURN_MS = 300L

/** `Medium`: as tall as its content, up to most of the screen. `Large`: the whole screen, for a form or a long list. */
enum class NessieSheetSize { Medium, Large }

/**
 * The action in the header of a sheet that finishes it: “Add”, “Send”. A sheet that only shows or
 * picks something has none, and closes with Close.
 */
class NessieSheetAction(
    val title: String,
    val enabled: Boolean = true,
    val isLoading: Boolean = false,
    val onClick: () -> Unit,
)

/**
 * The inside of a sheet: a header with its title and the way out, the content, and nothing else.
 * With a `confirm` action the leading button says Cancel; without one the trailing button says Close.
 */
@Composable
fun NessieSheetScaffold(
    title: String,
    onClose: () -> Unit,
    modifier: Modifier = Modifier,
    subtitle: String? = null,
    scrolls: Boolean = true,
    confirm: NessieSheetAction? = null,
    content: @Composable ColumnScope.() -> Unit,
) {
    val strings = LocalNessieStrings.current
    Column(modifier.fillMaxWidth()) {
        Row(
            Modifier
                .fillMaxWidth()
                .height(NessieSize.sheetHeaderHeight)
                .padding(start = if (confirm != null) NessieSpace.s8 else NessieSpace.s16, end = NessieSpace.s8),
            horizontalArrangement = Arrangement.spacedBy(NessieSpace.s8),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            if (confirm != null) {
                NessieButton(
                    strings.cancel,
                    onClose,
                    variant = NessieButtonVariant.Plain,
                    size = NessieButtonSize.Compact,
                )
            }
            Column(
                Modifier.weight(1f),
                horizontalAlignment = if (confirm != null) Alignment.CenterHorizontally else Alignment.Start,
            ) {
                NessieText(title, role = NessieTextRole.Heading, maxLines = 1, isHeading = true)
                if (subtitle != null) {
                    NessieText(subtitle, role = NessieTextRole.Caption, color = NessieColorRole.InkMuted, maxLines = 1)
                }
            }
            if (confirm != null) {
                NessieButton(
                    confirm.title,
                    confirm.onClick,
                    variant = NessieButtonVariant.Plain,
                    size = NessieButtonSize.Compact,
                    isLoading = confirm.isLoading,
                    enabled = confirm.enabled,
                )
            } else {
                NessieIconButton(
                    NessieIconName.Close,
                    strings.close,
                    onClose,
                    variant = NessieIconButtonVariant.Tinted,
                    size = NessieButtonSize.Compact,
                )
            }
        }
        NessieDivider()
        if (scrolls) {
            Column(
                Modifier
                    .weight(1f, fill = false)
                    .fillMaxWidth()
                    .verticalScroll(rememberScrollState())
                    .padding(vertical = NessieSpace.s16),
                horizontalAlignment = Alignment.CenterHorizontally,
            ) {
                MarginColumn(
                    Modifier.widthIn(max = NessieSize.readableWidth).fillMaxWidth(),
                    NessieSpace.s16,
                    content,
                )
            }
        } else {
            Column(Modifier.weight(1f, fill = false).fillMaxWidth(), content = content)
        }
    }
}

/**
 * A sheet over the screen for a short task that returns here: pick, add, confirm, read.
 * Anything a person may want to link to, or come back to, is a screen instead.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun NessieSheet(
    title: String,
    isPresented: Boolean,
    onClose: () -> Unit,
    subtitle: String? = null,
    size: NessieSheetSize = NessieSheetSize.Medium,
    scrolls: Boolean = true,
    confirm: NessieSheetAction? = null,
    content: @Composable ColumnScope.() -> Unit,
) {
    if (!isPresented) return
    val palette = LocalNessiePalette.current
    val scope = rememberCoroutineScope()
    // A sheet that is saving stays until the save ends.
    val busy by rememberUpdatedState(confirm?.isLoading == true)
    val state = rememberModalBottomSheetState(
        skipPartiallyExpanded = true,
        confirmValueChange = { target -> target != SheetValue.Hidden || !busy },
    )
    // Material reads the dialog's icon appearance when it creates the window.
    // Keep the page bar visible above the sheet even as its content grows.
    ModalBottomSheet(
        modifier = Modifier.statusBarsPadding(),
        properties = ModalBottomSheetProperties(
            isAppearanceLightStatusBars = !LocalNessieTheme.current.bar.isDark,
            isAppearanceLightNavigationBars = !palette.isDark,
        ),
        onDismissRequest = {
            if (!busy) onClose()
            // Material has hidden the sheet by now. One its page keeps, such as a sheet that is still saving, comes
            // back; one that closed has left the screen, and this scope with it.
            scope.launch {
                delay(SHEET_RETURN_MS)
                state.show()
            }
        },
        sheetState = state,
        shape = RoundedCornerShape(topStart = look.sheetRadius, topEnd = look.sheetRadius),
        containerColor = palette.surface,
        contentColor = palette.ink,
        tonalElevation = NessieSpace.s0,
        scrimColor = palette.scrim,
        dragHandle = null,
    ) {
        NessieTextScale {
            NessieSheetScaffold(
                title,
                onClose,
                if (size == NessieSheetSize.Large) Modifier.fillMaxHeight() else Modifier,
                subtitle = subtitle,
                scrolls = scrolls,
                confirm = confirm,
                content = content,
            )
        }
    }
}

private const val SEARCH_FROM = 8

@Composable
private fun <Value> SelectSheet(
    title: String,
    isPresented: Boolean,
    onClose: () -> Unit,
    options: List<NessieOption<Value>>,
    emptyTitle: String,
    multiple: Boolean,
    isSelected: (Value) -> Boolean,
    onToggle: (Value) -> Unit,
) {
    val strings = LocalNessieStrings.current
    var query by remember { mutableStateOf("") }
    val needle = query.trim().lowercase()
    val matches = if (needle.isEmpty()) {
        options
    } else {
        options.filter { option ->
            option.title.lowercase().contains(needle) || option.detail.orEmpty().lowercase().contains(needle)
        }
    }
    NessieSheet(
        title,
        isPresented,
        onClose,
        scrolls = false,
        confirm = if (multiple) NessieSheetAction(strings.done, onClick = onClose) else null,
    ) {
        if (options.size > SEARCH_FROM) {
            Box(Modifier.padding(horizontal = NessieSpace.s16, vertical = NessieSpace.s8)) {
                NessieSearchField(query, { query = it })
            }
        }
        if (matches.isEmpty()) {
            NessieEmptyState(emptyTitle, icon = NessieIconName.Search)
        } else {
            LazyColumn(Modifier.weight(1f, fill = false).fillMaxWidth()) {
                itemsIndexed(matches) { index, option ->
                    if (index > 0) NessieDivider(inset = NessieSpace.s16)
                    NessieChoiceRow(
                        option.title,
                        isSelected(option.value),
                        { onToggle(option.value) },
                        detail = option.detail,
                        kind = if (multiple) NessieChoiceKind.Multiple else NessieChoiceKind.Single,
                    )
                }
            }
        }
    }
}

/**
 * Picks one from a long list in a sheet, with search past eight choices, and closes. `emptyTitle`
 * is what the list says when the search matches nothing. For a handful of fixed choices use `NessieSelect`.
 */
@Composable
fun <Value> NessieSelectSheet(
    title: String,
    isPresented: Boolean,
    onClose: () -> Unit,
    options: List<NessieOption<Value>>,
    emptyTitle: String,
    value: Value?,
    onChange: (Value) -> Unit,
) {
    SelectSheet(title, isPresented, onClose, options, emptyTitle, multiple = false, isSelected = { it == value }) {
        onChange(it)
        onClose()
    }
}

/** Picks any number from a long list in a sheet, with search past eight choices, and closes with Done. */
@Composable
fun <Value> NessieSelectSheet(
    title: String,
    isPresented: Boolean,
    onClose: () -> Unit,
    options: List<NessieOption<Value>>,
    emptyTitle: String,
    values: List<Value>,
    onChangeValues: (List<Value>) -> Unit,
) {
    SelectSheet(title, isPresented, onClose, options, emptyTitle, multiple = true, isSelected = { it in values }) {
        onChangeValues(if (it in values) values - it else values + it)
    }
}

/** A few ways to go on from one tap, as a short sheet of rows. */
@Composable
fun NessieActions(title: String, isPresented: Boolean, onClose: () -> Unit, items: List<NessieMenuItem>) {
    NessieSheet(title, isPresented, onClose, scrolls = false) {
        // On a phone held sideways a long list is taller than the screen.
        Column(Modifier.verticalScroll(rememberScrollState())) {
            NessieSection(style = NessieSectionStyle.Plain) {
                for (item in items) {
                    NessieListRow(
                        item.title,
                        leading = item.icon?.let { NessieRowLeading.Icon(it) },
                        destructive = item.destructive,
                        onClick = if (item.enabled) {
                            {
                                onClose()
                                item.onClick()
                            }
                        } else {
                            null
                        },
                    )
                }
            }
        }
    }
}

/**
 * Asks before something that cannot be taken back, in the system's dialog. The confirming button
 * names the act (“Delete ticket”), never “OK”.
 */
@Composable
fun NessieConfirm(
    isPresented: Boolean,
    title: String,
    confirmTitle: String,
    cancelTitle: String,
    onConfirm: () -> Unit,
    onDismiss: () -> Unit,
    message: String? = null,
    destructive: Boolean = true,
) {
    if (!isPresented) return
    val confirm = {
        onDismiss()
        onConfirm()
    }
    AlertDialog(
        onDismissRequest = onDismiss,
        confirmButton = {
            NessieTextScale {
                NessieButton(confirmTitle, confirm, variant = NessieButtonVariant.Plain, destructive = destructive)
            }
        },
        dismissButton = {
            NessieTextScale { NessieButton(cancelTitle, onDismiss, variant = NessieButtonVariant.Plain) }
        },
        title = { NessieTextScale { NessieText(title, role = NessieTextRole.Heading) } },
        text = message?.let {
            {
                NessieTextScale { NessieText(it, role = NessieTextRole.Label, color = NessieColorRole.InkMuted) }
            }
        },
        shape = RoundedCornerShape(look.sheetRadius),
        containerColor = LocalNessiePalette.current.surface,
        tonalElevation = NessieSpace.s0,
    )
}
