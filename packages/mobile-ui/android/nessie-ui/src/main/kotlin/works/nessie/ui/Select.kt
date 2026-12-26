package works.nessie.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.onPlaced
import androidx.compose.ui.layout.positionInParent
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.style.TextAlign
import kotlin.math.roundToInt

/** One choice of a select, a segmented control or a choice list. */
data class NessieOption<Value>(
    val value: Value,
    val title: String,
    val detail: String? = null,
    val icon: NessieIconName? = null,
)

/** Picks one of a short, fixed list from a menu. For a long or searchable list use `NessieSelectSheet`. */
@Composable
fun <Value> NessieSelect(
    placeholder: String,
    value: Value?,
    onChange: (Value) -> Unit,
    options: List<NessieOption<Value>>,
    modifier: Modifier = Modifier,
    hasError: Boolean = false,
    enabled: Boolean = true,
) {
    val palette = LocalNessiePalette.current
    var isOpen by remember { mutableStateOf(false) }
    val current = options.firstOrNull { it.value == value }
    Box(modifier.nessieMargin().fillMaxWidth()) {
        NessiePressable(
            { isOpen = true },
            Modifier.fillMaxWidth().semantics { stateDescription = current?.title.orEmpty() },
            feedback = NessieFeedback.Fade,
            enabled = enabled,
            label = placeholder,
        ) {
            Row(
                Modifier.fillMaxWidth().nessieFieldFrame(palette, focused = isOpen, hasError = hasError),
                horizontalArrangement = Arrangement.spacedBy(NessieSpace.s8),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                NessieText(
                    current?.title ?: placeholder,
                    Modifier.weight(1f),
                    color = if (current != null) NessieColorRole.Ink else NessieColorRole.InkSubtle,
                )
                NessieIcon(NessieIconName.Unfold, size = NessieIconSize.Sm, color = NessieColorRole.InkSubtle)
            }
        }
        val items = options.map { option ->
            NessieMenuItem(
                title = option.title,
                icon = option.icon,
                isSelected = option.value == value,
                onClick = { onChange(option.value) },
            )
        }
        NessieMenuPopover(isOpen, listOf(items)) { isOpen = false }
    }
}

/**
 * Switches between two to four views of the same thing. More than four, or long titles: use
 * `NessieTabStrip`. `label` is spoken, not shown.
 */
@Composable
fun <Value> NessieSegmentedControl(
    label: String,
    value: Value,
    onChange: (Value) -> Unit,
    options: List<NessieOption<Value>>,
    modifier: Modifier = Modifier,
) {
    val palette = LocalNessiePalette.current
    val segment = RoundedCornerShape(NessieRadius.sm)
    Row(
        modifier
            .nessieMargin()
            .fillMaxWidth()
            .background(palette.surfaceRaised, RoundedCornerShape(NessieRadius.md))
            .padding(NessieSpace.s2)
            .selectableGroup()
            .semantics { contentDescription = label },
    ) {
        for (option in options) {
            val selected = option.value == value
            val lifted = if (selected) Modifier.nessieElevation(NessieElevation.Raised, segment) else Modifier
            NessiePressable(
                { onChange(option.value) },
                Modifier
                    .weight(1f)
                    .then(lifted)
                    .background(if (selected) palette.surface else Color.Transparent, segment)
                    .heightIn(min = NessieSize.controlCompact - NessieSpace.s4),
                feedback = NessieFeedback.Fade,
                role = Role.Tab,
                isSelected = selected,
                contentAlignment = Alignment.Center,
            ) {
                NessieText(
                    option.title,
                    role = if (selected) NessieTextRole.LabelStrong else NessieTextRole.Label,
                    color = if (selected) NessieColorRole.Ink else NessieColorRole.InkMuted,
                    maxLines = 1,
                )
            }
        }
    }
}

/** One tab of a `NessieTabStrip`. */
data class NessieTab<Value>(val value: Value, val title: String, val count: Int = 0)

/** The sections of a screen, as a strip that scrolls sideways. It sits under the top bar and never wraps. */
@Composable
fun <Value> NessieTabStrip(
    value: Value,
    onChange: (Value) -> Unit,
    tabs: List<NessieTab<Value>>,
    modifier: Modifier = Modifier,
) {
    val palette = LocalNessiePalette.current
    val scroll = rememberScrollState()
    // Where the chosen tab stands in the strip: its middle, in pixels.
    var middle by remember { mutableStateOf<Int?>(null) }
    var isPlaced by remember { mutableStateOf(false) }
    LaunchedEffect(middle, scroll.viewportSize) {
        // The chosen tab comes into view whole, with the ones beside it.
        val target = (middle ?: return@LaunchedEffect) - scroll.viewportSize / 2
        if (isPlaced) scroll.animateScrollTo(target) else scroll.scrollTo(target)
        isPlaced = true
    }
    Column(modifier.fillMaxWidth()) {
        Row(
            Modifier
                .horizontalScroll(scroll)
                .padding(horizontal = NessieSpace.s16)
                .selectableGroup(),
            horizontalArrangement = Arrangement.spacedBy(NessieSpace.s20),
        ) {
            for (tab in tabs) {
                val selected = tab.value == value
                val rule = if (selected) palette.accent else Color.Transparent
                val spot = if (selected) {
                    Modifier.onPlaced { middle = it.positionInParent().x.roundToInt() + it.size.width / 2 }
                } else {
                    Modifier
                }
                NessiePressable(
                    { onChange(tab.value) },
                    spot,
                    feedback = NessieFeedback.Fade,
                    role = Role.Tab,
                    isSelected = selected,
                ) {
                    Row(
                        Modifier
                            .heightIn(min = NessieSize.touchTarget)
                            .drawBehind {
                                val thickness = NessieSpace.s2.toPx()
                                drawRect(rule, Offset(0f, size.height - thickness), Size(size.width, thickness))
                            },
                        horizontalArrangement = Arrangement.spacedBy(NessieSpace.s6),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        NessieText(
                            tab.title,
                            role = if (selected) NessieTextRole.LabelStrong else NessieTextRole.Label,
                            color = if (selected) NessieColorRole.Ink else NessieColorRole.InkMuted,
                        )
                        if (tab.count > 0) {
                            NessieBadge(tab.count, tone = if (selected) NessieTone.Accent else NessieTone.Neutral)
                        }
                    }
                }
            }
        }
        NessieDivider()
    }
}

/** A small whole number, changed one step at a time. `label` is spoken, not shown. */
@Composable
fun NessieStepper(
    label: String,
    value: Int,
    onChange: (Int) -> Unit,
    min: Int,
    max: Int,
    modifier: Modifier = Modifier,
) {
    val strings = LocalNessieStrings.current
    Row(
        modifier.nessieMargin(),
        horizontalArrangement = Arrangement.spacedBy(NessieSpace.s4),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        NessieIconButton(
            NessieIconName.Minus,
            strings.decrease,
            { onChange(value - 1) },
            variant = NessieIconButtonVariant.Tinted,
            size = NessieButtonSize.Compact,
            enabled = value > min,
        )
        NessieText(
            value.toString(),
            Modifier.widthIn(min = NessieSpace.s32).clearAndSetSemantics {
                contentDescription = "$label: $value"
                liveRegion = LiveRegionMode.Polite
            },
            role = NessieTextRole.BodyStrong,
            textAlign = TextAlign.Center,
            tabularNumbers = true,
        )
        NessieIconButton(
            NessieIconName.Plus,
            strings.increase,
            { onChange(value + 1) },
            variant = NessieIconButtonVariant.Tinted,
            size = NessieButtonSize.Compact,
            enabled = value < max,
        )
    }
}
