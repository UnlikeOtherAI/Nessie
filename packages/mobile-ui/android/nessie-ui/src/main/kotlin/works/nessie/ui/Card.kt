package works.nessie.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Dp

/** Set by `NessieArrangeGrid`, where a tile's width is the person's choice. */
internal val LocalNessieCardFills = staticCompositionLocalOf { false }

/**
 * A framed surface for one self-contained thing: a card in a conversation, a result, a summary.
 * It fills a phone's column and stops at a readable width on a tablet. A card never holds another card.
 */
@Composable
fun NessieCard(modifier: Modifier = Modifier, content: @Composable ColumnScope.() -> Unit) {
    val palette = LocalNessiePalette.current
    val shape = RoundedCornerShape(look.cardRadius)
    val widest = if (LocalNessieCardFills.current) Dp.Unspecified else NessieSize.readableWidth
    Column(
        modifier
            .nessieMargin(NessieMargin.Page)
            .widthIn(max = widest)
            .fillMaxWidth()
            .background(if (look.isOpen) palette.surface else palette.surfaceRaised, shape)
            .border(NessieSize.borderWidth, palette.border, shape)
            .padding(if (look.isOpen) NessieSpace.s16 else NessieSpace.s12),
        verticalArrangement = Arrangement.spacedBy(NessieSpace.s8),
        content = content,
    )
}

/** A card's title with an optional line above it and a status beside it. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun NessieCardHeader(
    title: String,
    modifier: Modifier = Modifier,
    eyebrow: String? = null,
    status: String? = null,
    tone: NessieTone = NessieTone.Neutral,
) {
    Column(
        modifier.fillMaxWidth().semantics(mergeDescendants = true) {},
        verticalArrangement = Arrangement.spacedBy(NessieSpace.s2),
    ) {
        if (eyebrow != null) {
            NessieText(eyebrow, role = NessieTextRole.CaptionStrong, color = NessieColorRole.InkMuted)
        }
        FlowRow(
            Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalArrangement = Arrangement.spacedBy(NessieSpace.s8),
        ) {
            NessieText(
                title,
                Modifier.alignByBaseline().padding(end = NessieSpace.s8),
                role = NessieTextRole.LabelStrong,
            )
            if (status != null) NessiePill(status, Modifier.alignByBaseline(), tone = tone)
        }
    }
}

/** A quoted region inside a card or a page: a preview, an excerpt, what will be sent. Not a second card. */
@Composable
fun NessieInset(modifier: Modifier = Modifier, content: @Composable ColumnScope.() -> Unit) {
    val palette = LocalNessiePalette.current
    val shape = RoundedCornerShape(NessieRadius.md)
    Column(
        modifier
            .nessieMargin()
            .fillMaxWidth()
            .background(palette.surface, shape)
            .border(NessieSize.borderWidth, palette.border, shape)
            .padding(NessieSpace.s8),
        verticalArrangement = Arrangement.spacedBy(NessieSpace.s6),
        content = content,
    )
}

/**
 * Something the reader needs to know here, with what to do about it. Its content is its actions.
 * `onDismiss` adds a close button for a notice that can be put away.
 */
@Composable
fun NessieNotice(
    message: String,
    modifier: Modifier = Modifier,
    title: String? = null,
    tone: NessieTone = NessieTone.Info,
    onDismiss: (() -> Unit)? = null,
    content: (@Composable ColumnScope.() -> Unit)? = null,
) {
    val palette = LocalNessiePalette.current
    Row(
        modifier
            .nessieMargin(NessieMargin.Page)
            .fillMaxWidth()
            .background(palette.toneSoft(tone), RoundedCornerShape(look.cardRadius))
            .padding(NessieSpace.s12)
            .semantics { liveRegion = LiveRegionMode.Polite },
        horizontalArrangement = Arrangement.spacedBy(NessieSpace.s8),
        verticalAlignment = Alignment.Top,
    ) {
        NessieIcon(tone.icon, tint = palette.toneFill(tone))
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(NessieSpace.s4)) {
            if (title != null) NessieText(title, role = NessieTextRole.LabelStrong)
            NessieText(message, role = NessieTextRole.Label)
            content?.invoke(this)
        }
        if (onDismiss != null) {
            NessiePressable(onDismiss, feedback = NessieFeedback.Fade, label = LocalNessieStrings.current.close) {
                NessieIcon(NessieIconName.Close, size = NessieIconSize.Sm, color = NessieColorRole.InkMuted)
            }
        }
    }
}

/** A row that opens to show detail most readers skip. */
@Composable
fun NessieDisclosure(
    title: String,
    isExpanded: Boolean,
    onToggle: (Boolean) -> Unit,
    modifier: Modifier = Modifier,
    detail: String? = null,
    content: @Composable ColumnScope.() -> Unit,
) {
    val strings = LocalNessieStrings.current
    Column(modifier.fillMaxWidth()) {
        NessiePressable(
            { onToggle(!isExpanded) },
            Modifier.semantics { stateDescription = if (isExpanded) strings.hide else strings.show },
        ) {
            NessieRowLayout(
                trailing = {
                    NessieIcon(
                        if (isExpanded) NessieIconName.ChevronDown else NessieIconName.ChevronRight,
                        size = NessieIconSize.Sm,
                        color = NessieColorRole.InkSubtle,
                    )
                },
            ) {
                NessieText(title)
                if (detail != null) {
                    NessieText(detail, role = NessieTextRole.Footnote, color = NessieColorRole.InkMuted)
                }
            }
        }
        if (isExpanded) content()
    }
}

/** One number a person watches, with what it counts and an optional line about how it is doing. */
@Composable
fun NessieStatTile(
    label: String,
    value: String,
    modifier: Modifier = Modifier,
    caption: String? = null,
    tone: NessieTone = NessieTone.Neutral,
) {
    val palette = LocalNessiePalette.current
    Column(
        modifier
            .background(palette.surfaceRaised, RoundedCornerShape(NessieRadius.lg))
            .padding(NessieSpace.s12)
            .semantics(mergeDescendants = true) {},
        verticalArrangement = Arrangement.spacedBy(NessieSpace.s4),
    ) {
        NessieText(label, role = NessieTextRole.Caption, color = NessieColorRole.InkMuted)
        NessieText(value, role = NessieTextRole.Title, maxLines = 1, tabularNumbers = true)
        if (caption != null) {
            NessieText(
                caption,
                role = NessieTextRole.Caption,
                tint = if (tone == NessieTone.Neutral) palette.inkSubtle else palette.toneText(tone),
            )
        }
    }
}

/** Stat tiles two to a row, each row as tall as its taller tile. A tile left alone on the last row fills it. */
@Composable
fun NessieStatGrid(modifier: Modifier = Modifier, content: @Composable () -> Unit) {
    Layout(content, modifier.nessieMargin(NessieMargin.Page).fillMaxWidth()) { measurables, constraints ->
        val gap = NessieSpace.s8.roundToPx()
        val width = constraints.maxWidth
        val column = (width - gap) / 2
        var top = 0
        val placed = measurables.chunked(2).map { pair ->
            val cell = if (pair.size == 1) width else column
            val height = pair.maxOf { it.minIntrinsicHeight(cell) }
            val row = pair.map { it.measure(Constraints.fixed(cell, height)) } to top
            top += height + gap
            row
        }
        layout(width, (top - gap).coerceAtLeast(0)) {
            for ((row, y) in placed) {
                row.forEachIndexed { index, placeable -> placeable.placeRelative(index * (column + gap), y) }
            }
        }
    }
}
