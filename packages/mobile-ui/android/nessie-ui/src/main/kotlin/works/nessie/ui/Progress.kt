package works.nessie.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.ProgressBarRangeInfo
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.progressBarRangeInfo
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow

/**
 * Work of known length, from 0 to 1. `label` is spoken; show it in text beside the bar when the
 * reader needs it too.
 */
@Composable
fun NessieProgressBar(
    value: Float,
    label: String,
    modifier: Modifier = Modifier,
    tone: NessieTone = NessieTone.Accent,
) {
    val palette = LocalNessiePalette.current
    val fraction = value.coerceIn(0f, 1f)
    val shape = RoundedCornerShape(NessieRadius.full)
    Box(
        modifier
            .nessieMargin()
            .fillMaxWidth()
            .height(NessieSpace.s6)
            .clip(shape)
            .background(palette.surfacePressed)
            .clearAndSetSemantics {
                contentDescription = label
                progressBarRangeInfo = ProgressBarRangeInfo(fraction, 0f..1f)
            },
    ) {
        Box(Modifier.fillMaxWidth(fraction).fillMaxHeight().background(palette.toneFill(tone), shape))
    }
}

enum class NessieStepState { Done, Current, Pending, Failed }

/** One step of a `NessieStepList`. */
data class NessieStep(val title: String, val state: NessieStepState, val detail: String? = null)

private val NessieStepState.icon: NessieIconName
    get() = when (this) {
        NessieStepState.Done -> NessieIconName.CheckCircle
        NessieStepState.Current -> NessieIconName.RadioOn
        NessieStepState.Pending -> NessieIconName.RadioOff
        NessieStepState.Failed -> NessieIconName.Error
    }

private val NessieStepState.color: NessieColorRole
    get() = when (this) {
        NessieStepState.Done -> NessieColorRole.Success
        NessieStepState.Current -> NessieColorRole.Accent
        NessieStepState.Pending -> NessieColorRole.InkSubtle
        NessieStepState.Failed -> NessieColorRole.Danger
    }

/** The steps of a setup or a run, in order, each saying where it stands. */
@Composable
fun NessieStepList(steps: List<NessieStep>, modifier: Modifier = Modifier) {
    val palette = LocalNessiePalette.current
    Column(modifier.nessieMargin().fillMaxWidth()) {
        steps.forEachIndexed { index, step ->
            Row(
                Modifier.fillMaxWidth().height(IntrinsicSize.Min).semantics(mergeDescendants = true) {},
                horizontalArrangement = Arrangement.spacedBy(NessieSpace.s12),
            ) {
                Column(
                    Modifier.fillMaxHeight(),
                    verticalArrangement = Arrangement.spacedBy(NessieSpace.s2),
                    horizontalAlignment = Alignment.CenterHorizontally,
                ) {
                    NessieIcon(step.state.icon, size = NessieIconSize.Lg, color = step.state.color)
                    if (index < steps.lastIndex) {
                        Box(Modifier.weight(1f).width(NessieSpace.s2).background(palette.divider))
                    }
                }
                Column(
                    Modifier.weight(1f).padding(bottom = NessieSpace.s16),
                    verticalArrangement = Arrangement.spacedBy(NessieSpace.s2),
                ) {
                    NessieText(
                        step.title,
                        role = if (step.state == NessieStepState.Current) {
                            NessieTextRole.BodyStrong
                        } else {
                            NessieTextRole.Body
                        },
                        color = if (step.state == NessieStepState.Pending) {
                            NessieColorRole.InkMuted
                        } else {
                            NessieColorRole.Ink
                        },
                    )
                    if (step.detail != null) {
                        NessieText(
                            step.detail,
                            role = NessieTextRole.Footnote,
                            color = if (step.state == NessieStepState.Failed) {
                                NessieColorRole.DangerText
                            } else {
                                NessieColorRole.InkMuted
                            },
                        )
                    }
                }
            }
        }
    }
}

/** One event of an activity feed or a run: what happened, when, and optionally more under it. */
@Composable
fun NessieTimelineItem(
    title: String,
    modifier: Modifier = Modifier,
    meta: String? = null,
    tone: NessieTone = NessieTone.Neutral,
    isLast: Boolean = false,
    content: (@Composable ColumnScope.() -> Unit)? = null,
) {
    val palette = LocalNessiePalette.current
    Row(
        modifier.nessieMargin().fillMaxWidth().height(IntrinsicSize.Min),
        horizontalArrangement = Arrangement.spacedBy(NessieSpace.s12),
    ) {
        Column(
            Modifier.width(NessieSize.iconMd).fillMaxHeight().padding(top = NessieSpace.s6),
            verticalArrangement = Arrangement.spacedBy(NessieSpace.s4),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            NessieDot(tone = tone)
            if (!isLast) Box(Modifier.weight(1f).width(NessieSize.borderWidth).background(palette.divider))
        }
        Column(
            Modifier.weight(1f).padding(bottom = NessieSpace.s16),
            verticalArrangement = Arrangement.spacedBy(NessieSpace.s4),
        ) {
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(NessieSpace.s8)) {
                NessieText(title, Modifier.weight(1f).alignByBaseline(), role = NessieTextRole.Label)
                if (meta != null) {
                    NessieText(
                        meta,
                        Modifier.alignByBaseline(),
                        role = NessieTextRole.Caption,
                        color = NessieColorRole.InkSubtle,
                    )
                }
            }
            content?.invoke(this)
        }
    }
}

/** Text a machine reads: an identifier, a command, a log. `wraps = false` scrolls sideways instead. */
@Composable
fun NessieCodeBlock(text: String, modifier: Modifier = Modifier, wraps: Boolean = true) {
    val palette = LocalNessiePalette.current
    val scroll = if (wraps) Modifier else Modifier.horizontalScroll(rememberScrollState())
    Box(
        modifier
            .nessieMargin()
            .fillMaxWidth()
            .background(palette.surfaceSunken, RoundedCornerShape(NessieRadius.md))
            .then(scroll),
    ) {
        NessieText(text, Modifier.padding(NessieSpace.s12), role = NessieTextRole.Mono, selectable = true)
    }
}

/** A file: attached to a message, to a ticket, or about to be sent. `progress`, from 0 to 1, shows an upload. */
@Composable
fun NessieAttachmentPill(
    name: String,
    modifier: Modifier = Modifier,
    detail: String? = null,
    icon: NessieIconName = NessieIconName.File,
    progress: Float? = null,
    onClick: (() -> Unit)? = null,
    onRemove: (() -> Unit)? = null,
) {
    val palette = LocalNessiePalette.current
    val shape = RoundedCornerShape(NessieRadius.md)
    val label = @Composable {
        Row(
            horizontalArrangement = Arrangement.spacedBy(NessieSpace.s8),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            NessieIcon(icon, color = NessieColorRole.InkSubtle)
            Column(
                Modifier.widthIn(min = NessieSize.avatarXxl).weight(1f, fill = false),
                verticalArrangement = Arrangement.spacedBy(NessieSpace.s2),
            ) {
                NessieText(
                    name,
                    role = NessieTextRole.LabelStrong,
                    maxLines = 1,
                    overflow = TextOverflow.MiddleEllipsis,
                )
                if (progress != null) {
                    NessieProgressBar(progress, name, Modifier.width(NessieSize.avatarXxl))
                } else if (detail != null) {
                    NessieText(detail, role = NessieTextRole.Caption, color = NessieColorRole.InkSubtle, maxLines = 1)
                }
            }
        }
    }
    Row(
        modifier
            .nessieMargin()
            .heightIn(min = NessieSize.touchTarget)
            .background(palette.surfaceRaised, shape)
            .border(NessieSize.borderWidth, palette.border, shape)
            .padding(horizontal = NessieSpace.s12, vertical = NessieSpace.s6),
        horizontalArrangement = Arrangement.spacedBy(NessieSpace.s8),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (onClick != null) {
            NessiePressable(onClick, Modifier.weight(1f, fill = false), feedback = NessieFeedback.Fade) { label() }
        } else {
            Box(Modifier.weight(1f, fill = false)) { label() }
        }
        if (onRemove != null) {
            NessiePressable(onRemove, feedback = NessieFeedback.Fade, label = LocalNessieStrings.current.remove) {
                NessieIcon(NessieIconName.Close, size = NessieIconSize.Sm, color = NessieColorRole.InkMuted)
            }
        }
    }
}
