package works.nessie.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.painter.Painter
import androidx.compose.ui.layout.layout
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.style.TextAlign

/** The bones of every row: something leading, the content, something trailing. Use it for a row no other row fits. */
@Composable
fun NessieRowLayout(
    modifier: Modifier = Modifier,
    leading: (@Composable () -> Unit)? = null,
    trailing: (@Composable () -> Unit)? = null,
    content: @Composable ColumnScope.() -> Unit,
) {
    Row(
        modifier
            .fillMaxWidth()
            .heightIn(min = NessieSize.rowMinHeight)
            .padding(horizontal = NessieSpace.s16, vertical = NessieSpace.s8),
        horizontalArrangement = Arrangement.spacedBy(NessieSpace.s12),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        leading?.invoke()
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(NessieSpace.s2), content = content)
        trailing?.invoke()
    }
}

/** What a row shows before its text. `Dot` is an unread or live mark. */
sealed interface NessieRowLeading {
    data class Icon(val name: NessieIconName, val tone: NessieTone = NessieTone.Neutral) : NessieRowLeading

    data class Avatar(
        val name: String,
        val image: Painter? = null,
        val icon: NessieIconName? = null,
        val shape: NessieAvatarShape = NessieAvatarShape.Circle,
        val presence: NessiePresence? = null,
        val mark: NessieMarkName? = null,
    ) : NessieRowLeading

    data class Dot(val tone: NessieTone = NessieTone.Accent) : NessieRowLeading

    /** A service's or network's own mark. */
    data class Mark(val name: NessieMarkName) : NessieRowLeading

    data class Stage(val stage: NessieStage) : NessieRowLeading
}

/**
 * What a row shows after its text. `Chevron`: the row opens something. `Value`: the current value
 * of what it opens. `Check`: the row is the chosen one.
 */
sealed interface NessieRowAccessory {
    data object Chevron : NessieRowAccessory

    data class Value(val text: String) : NessieRowAccessory

    data object Check : NessieRowAccessory

    data class Badge(val count: Int) : NessieRowAccessory

    data class Pill(val text: String, val tone: NessieTone = NessieTone.Neutral) : NessieRowAccessory
}

/** Keeps a trailing value from taking more than half of the row. */
private fun Modifier.atMostHalfWidth(): Modifier = layout { measurable, constraints ->
    val limit = if (constraints.hasBoundedWidth) constraints.maxWidth / 2 else constraints.maxWidth
    val placeable = measurable.measure(constraints.copy(minWidth = 0, maxWidth = limit))
    layout(placeable.width, placeable.height) { placeable.placeRelative(0, 0) }
}

@Composable
private fun RowLeading(leading: NessieRowLeading, destructive: Boolean) {
    val palette = LocalNessiePalette.current
    when (leading) {
        is NessieRowLeading.Icon -> NessieIcon(
            leading.name,
            size = NessieIconSize.Lg,
            tint = when {
                destructive -> palette.dangerText
                leading.tone == NessieTone.Neutral -> palette.inkSubtle
                else -> palette.toneFill(leading.tone)
            },
        )
        // The title already says the name the picture would speak.
        is NessieRowLeading.Avatar -> NessieAvatar(
            leading.name,
            modifier = Modifier.clearAndSetSemantics {},
            image = leading.image,
            icon = leading.icon,
            shape = leading.shape,
            presence = leading.presence,
            mark = leading.mark,
        )
        is NessieRowLeading.Dot -> NessieDot(tone = leading.tone)
        is NessieRowLeading.Mark -> NessieBrandMark(leading.name, size = NessieIconSize.Lg)
        is NessieRowLeading.Stage -> NessieStageMark(leading.stage, size = NessieIconSize.Lg)
    }
}

@Composable
private fun RowAccessory(accessory: NessieRowAccessory) {
    when (accessory) {
        NessieRowAccessory.Chevron -> RowChevron()
        is NessieRowAccessory.Value -> Row(
            Modifier.atMostHalfWidth(),
            horizontalArrangement = Arrangement.spacedBy(NessieSpace.s4),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            NessieText(
                accessory.text,
                Modifier.weight(1f, fill = false),
                color = NessieColorRole.InkMuted,
                maxLines = 1,
            )
            RowChevron()
        }
        NessieRowAccessory.Check -> NessieIcon(NessieIconName.Check, color = NessieColorRole.Link)
        is NessieRowAccessory.Badge -> NessieBadge(accessory.count)
        is NessieRowAccessory.Pill -> NessiePill(accessory.text, tone = accessory.tone)
    }
}

@Composable
private fun RowChevron() {
    NessieIcon(NessieIconName.ChevronRight, size = NessieIconSize.Sm, color = NessieColorRole.InkSubtle)
}

/** A lifecycle stage named under a row's text: the stage's mark and name, in its colour. */
public data class NessieStageTag(val name: String, val stage: NessieStage)

/**
 * The row of every list: a title, an optional second line, an optional time or amount beside the
 * title, a leading mark and a trailing accessory. With `onClick` the whole row is the button.
 * A row that has both a time and a badge or pill puts the badge under the time, on the second line.
 */
@Composable
fun NessieListRow(
    title: String,
    modifier: Modifier = Modifier,
    subtitle: String? = null,
    meta: String? = null,
    leading: NessieRowLeading? = null,
    accessory: NessieRowAccessory? = null,
    isEmphasized: Boolean = false,
    isSelected: Boolean = false,
    destructive: Boolean = false,
    titleLines: Int = 2,
    subtitleLines: Int = 2,
    accessibilityLabel: String? = null,
    stageTag: NessieStageTag? = null,
    onClick: (() -> Unit)? = null,
) {
    val palette = LocalNessiePalette.current
    // A badge or pill sits under the time, on the second line, so the title keeps its width.
    val stacked = accessory.takeIf {
        meta != null && (it is NessieRowAccessory.Badge || it is NessieRowAccessory.Pill)
    }
    // When the whole button has a spoken label, don't read the visible text
    // and the abbreviated badge a second time. The press and selection stay on the button.
    val labelled = onClick != null && !accessibilityLabel.isNullOrBlank()
    val row = @Composable {
        NessieRowLayout(
            Modifier.background(if (isSelected) palette.accentSoft else Color.Transparent)
                .then(if (labelled) Modifier.clearAndSetSemantics {} else Modifier),
            leading = leading?.let { { RowLeading(it, destructive) } },
            trailing = if (accessory != null && stacked == null) ({ RowAccessory(accessory) }) else null,
        ) {
            Row(horizontalArrangement = Arrangement.spacedBy(NessieSpace.s8)) {
                NessieText(
                    title,
                    Modifier.weight(1f).alignByBaseline(),
                    role = if (isEmphasized) NessieTextRole.BodyStrong else NessieTextRole.Body,
                    color = if (destructive) NessieColorRole.DangerText else NessieColorRole.Ink,
                    maxLines = titleLines,
                )
                if (meta != null) {
                    NessieText(
                        meta,
                        Modifier.alignByBaseline(),
                        role = NessieTextRole.Caption,
                        color = NessieColorRole.InkSubtle,
                        maxLines = 1,
                    )
                }
            }
            if (stacked != null) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(NessieSpace.s8, Alignment.End),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    if (subtitle != null) {
                        NessieText(
                            subtitle,
                            Modifier.weight(1f),
                            role = NessieTextRole.Label,
                            color = NessieColorRole.InkMuted,
                            maxLines = subtitleLines,
                        )
                    }
                    RowAccessory(stacked)
                }
            } else if (subtitle != null) {
                NessieText(
                    subtitle,
                    role = NessieTextRole.Label,
                    color = NessieColorRole.InkMuted,
                    maxLines = subtitleLines,
                )
            }
            stageTag?.let { NessiePill(it.name, stage = it.stage) }
        }
    }
    if (onClick == null) {
        Column(modifier) { row() }
    } else {
        // The ticked row of several is the selected one to a screen reader, as the open row is.
        val chosen = isSelected || accessory == NessieRowAccessory.Check
        NessiePressable(onClick, modifier, isSelected = chosen, label = accessibilityLabel?.takeIf { labelled }) { row() }
    }
}

/** A fact: a label and its value. With a tone the value is a pill. A long value moves under its label. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun NessieValueRow(
    label: String,
    value: String,
    modifier: Modifier = Modifier,
    isMonospaced: Boolean = false,
    tone: NessieTone? = null,
) {
    NessieRowLayout(modifier.semantics(mergeDescendants = true) {}) {
        FlowRow(
            Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalArrangement = Arrangement.spacedBy(NessieSpace.s2),
        ) {
            NessieText(
                label,
                Modifier.alignByBaseline().padding(end = NessieSpace.s12),
                color = NessieColorRole.InkMuted,
            )
            if (tone != null) {
                NessiePill(value, Modifier.alignByBaseline(), tone = tone)
            } else {
                NessieText(
                    value,
                    Modifier.alignByBaseline(),
                    role = if (isMonospaced) NessieTextRole.Mono else NessieTextRole.Body,
                    selectable = true,
                )
            }
        }
    }
}

/**
 * A setting that is on or off. It saves the moment it changes; there is no Save button beside it.
 * `lockedReason` says why it cannot be changed and replaces the detail line. The whole row is the switch.
 */
@Composable
fun NessieSwitchRow(
    title: String,
    value: Boolean,
    onChange: (Boolean) -> Unit,
    modifier: Modifier = Modifier,
    detail: String? = null,
    icon: NessieIconName? = null,
    isBusy: Boolean = false,
    lockedReason: String? = null,
    mark: NessieMarkName? = null,
) {
    val palette = LocalNessiePalette.current
    val line = lockedReason ?: detail
    val enabled = lockedReason == null
    NessieRowLayout(
        modifier.toggleable(
            value = value,
            interactionSource = remember { MutableInteractionSource() },
            indication = pressIndication(NessieFeedback.Highlight),
            enabled = enabled,
            role = Role.Switch,
            onValueChange = onChange,
        ),
        leading = mark?.let { { NessieBrandMark(it, size = NessieIconSize.Lg) } }
            ?: icon?.let { { NessieIcon(it, size = NessieIconSize.Lg, color = NessieColorRole.InkSubtle) } },
        trailing = {
            Row(
                horizontalArrangement = Arrangement.spacedBy(NessieSpace.s8),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                if (isBusy) NessieActivityIndicator(palette.inkSubtle)
                Switch(
                    checked = value,
                    onCheckedChange = null,
                    enabled = enabled,
                    colors = SwitchDefaults.colors(
                        checkedThumbColor = palette.onAccent,
                        checkedTrackColor = palette.accent,
                        checkedBorderColor = Color.Transparent,
                        uncheckedThumbColor = palette.onAccent,
                        uncheckedTrackColor = palette.surfacePressed,
                        uncheckedBorderColor = Color.Transparent,
                        disabledCheckedThumbColor = palette.onAccent,
                        disabledCheckedTrackColor = palette.accent.copy(alpha = NessieOpacity.disabled),
                        disabledCheckedBorderColor = Color.Transparent,
                        disabledUncheckedThumbColor = palette.onAccent,
                        disabledUncheckedTrackColor = palette.surfacePressed.copy(alpha = NessieOpacity.disabled),
                        disabledUncheckedBorderColor = Color.Transparent,
                    ),
                )
            }
        },
    ) {
        NessieText(title)
        if (line != null) NessieText(line, role = NessieTextRole.Footnote, color = NessieColorRole.InkMuted)
    }
}

/** `Single`: one of several. `Multiple`: any number of several. */
enum class NessieChoiceKind { Single, Multiple }

/** The mark of a choice row: a radio for one of several, a checkbox for any number. */
@Composable
fun NessieSelectionMark(
    kind: NessieChoiceKind,
    isOn: Boolean,
    modifier: Modifier = Modifier,
    isMixed: Boolean = false,
) {
    val name = when {
        kind == NessieChoiceKind.Single -> if (isOn) NessieIconName.RadioOn else NessieIconName.RadioOff
        isMixed -> NessieIconName.CheckboxMixed
        isOn -> NessieIconName.CheckboxOn
        else -> NessieIconName.CheckboxOff
    }
    NessieIcon(
        name,
        modifier,
        size = NessieIconSize.Lg,
        color = if (isOn || isMixed) NessieColorRole.Accent else NessieColorRole.InkSubtle,
    )
}

/**
 * One choice of a list of choices, with room for a line that explains it. A [lockedReason] says why a choice
 * cannot be taken and keeps it in the list, dimmed; [enabled] dims one that is only busy. [titleFontFamily]
 * draws the title as a sample of what it names, a font's own family.
 */
@Composable
fun NessieChoiceRow(
    title: String,
    isSelected: Boolean,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    detail: String? = null,
    kind: NessieChoiceKind = NessieChoiceKind.Single,
    enabled: Boolean = true,
    lockedReason: String? = null,
    titleFontFamily: FontFamily? = null,
) {
    val open = enabled && lockedReason == null
    NessieRowLayout(
        modifier.alpha(if (open) 1f else NessieOpacity.disabled).selectable(
            selected = isSelected,
            enabled = open,
            interactionSource = remember { MutableInteractionSource() },
            indication = pressIndication(NessieFeedback.Highlight),
            role = if (kind == NessieChoiceKind.Single) Role.RadioButton else Role.Checkbox,
            onClick = onClick,
        ),
        leading = { NessieSelectionMark(kind, isSelected) },
    ) {
        NessieText(title, fontFamily = titleFontFamily)
        for (line in listOfNotNull(detail, lockedReason).filter(String::isNotEmpty)) {
            NessieText(line, role = NessieTextRole.Footnote, color = NessieColorRole.InkMuted)
        }
    }
}

/** One more fact of a data row: a label and its value. */
data class NessieDataCell(
    val label: String,
    val value: String,
    /** The value's share of the largest in its column, drawn as a bar under it. */
    val share: Float? = null,
)

/** The length of a value beside the others of its column. The words above it say the value. */
@Composable
private fun CellBar(share: Float) {
    val palette = LocalNessiePalette.current
    val shape = RoundedCornerShape(NessieRadius.full)
    Box(Modifier.fillMaxWidth().height(NessieSpace.s4).background(palette.surfaceSunken, shape)) {
        Box(Modifier.fillMaxWidth(share.coerceIn(0f, 1f)).fillMaxHeight().background(palette.accent, shape))
    }
}

/**
 * A record on a phone: what a table row becomes. The title and the amount lead; the status is a
 * pill; any further columns are label and value pairs underneath.
 */
@Composable
fun NessieDataRow(
    title: String,
    modifier: Modifier = Modifier,
    subtitle: String? = null,
    amount: String? = null,
    status: String? = null,
    statusTone: NessieTone = NessieTone.Neutral,
    cells: List<NessieDataCell> = emptyList(),
    onClick: (() -> Unit)? = null,
) {
    val row = @Composable {
        Column(
            Modifier
                .fillMaxWidth()
                .heightIn(min = NessieSize.rowMinHeight)
                .padding(horizontal = NessieSpace.s16, vertical = NessieSpace.s12),
            verticalArrangement = Arrangement.spacedBy(NessieSpace.s8),
        ) {
            Row(horizontalArrangement = Arrangement.spacedBy(NessieSpace.s12)) {
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(NessieSpace.s2)) {
                    NessieText(title, role = NessieTextRole.BodyStrong)
                    if (subtitle != null) {
                        NessieText(subtitle, role = NessieTextRole.Label, color = NessieColorRole.InkMuted)
                    }
                }
                Column(
                    verticalArrangement = Arrangement.spacedBy(NessieSpace.s4),
                    horizontalAlignment = Alignment.End,
                ) {
                    if (amount != null) NessieText(amount, role = NessieTextRole.BodyStrong, tabularNumbers = true)
                    if (status != null) NessiePill(status, tone = statusTone)
                }
            }
            if (cells.isNotEmpty()) {
                Column(verticalArrangement = Arrangement.spacedBy(NessieSpace.s2)) {
                    for (cell in cells) {
                        Row(horizontalArrangement = Arrangement.spacedBy(NessieSpace.s12)) {
                            NessieText(
                                cell.label,
                                Modifier.weight(1f),
                                role = NessieTextRole.Caption,
                                color = NessieColorRole.InkSubtle,
                            )
                            NessieText(
                                cell.value,
                                role = NessieTextRole.Label,
                                color = NessieColorRole.InkMuted,
                                textAlign = TextAlign.End,
                                tabularNumbers = true,
                            )
                        }
                        cell.share?.let { CellBar(it) }
                    }
                }
            }
        }
    }
    if (onClick == null) {
        Column(modifier.semantics(mergeDescendants = true) {}) { row() }
    } else {
        NessiePressable(onClick, modifier) { row() }
    }
}
