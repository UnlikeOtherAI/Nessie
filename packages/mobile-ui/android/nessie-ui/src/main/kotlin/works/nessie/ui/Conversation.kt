package works.nessie.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.semantics.ProgressBarRangeInfo
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.progressBarRangeInfo
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.KeyboardCapitalization

/** One reaction under a message: the emoji, how many people chose it, and whether the reader did. */
data class NessieReaction(val emoji: String, val count: Int, val isMine: Boolean = false)

/** A reaction and its count. Pressing adds or takes back the reader's own. */
@Composable
fun NessieReactionChip(
    reaction: NessieReaction,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    accessibilityLabel: String? = null,
    isDisabled: Boolean = false,
) {
    val palette = LocalNessiePalette.current
    val shape = RoundedCornerShape(NessieRadius.full)
    NessiePressable(
        onClick,
        modifier.heightIn(min = NessieSize.controlRegular),
        feedback = NessieFeedback.Fade,
        enabled = !isDisabled,
        label = accessibilityLabel ?: "${reaction.emoji} ${reaction.count}",
        isSelected = reaction.isMine,
    ) {
        Row(
            Modifier.clearAndSetSemantics {}
                .heightIn(min = NessieSize.avatarSm)
                .background(if (reaction.isMine) palette.accentSoft else palette.surfaceRaised, shape)
                .border(NessieSize.borderWidth, if (reaction.isMine) palette.link else Color.Transparent, shape)
                .padding(horizontal = NessieSpace.s8),
            horizontalArrangement = Arrangement.spacedBy(NessieSpace.s4),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            NessieText(reaction.emoji, role = NessieTextRole.Label)
            NessieText(
                reaction.count.toString(),
                role = NessieTextRole.CaptionStrong,
                color = if (reaction.isMine) NessieColorRole.Link else NessieColorRole.InkMuted,
                tabularNumbers = true,
            )
        }
    }
}

/** Where a message stands on its way out. A failed one carries the sentence to show. */
sealed interface NessieMessageState {
    data object Sent : NessieMessageState

    data object Sending : NessieMessageState

    data class Failed(val message: String) : NessieMessageState
}

/**
 * One message of a conversation: who said it, when, and what. Give `text` for plain prose, or
 * content for a card or media; everything around the body is the same everywhere. `avatar` is a
 * `NessieAvatar`. `tag` marks the kind of author (“Agent”); `note` follows the time (“edited”).
 * Both arrive translated. On a `side` the menu opens with a long press, and the caller puts the words
 * of its own content in a `NessieBubble`.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun NessieMessageRow(
    author: String,
    time: String,
    avatar: @Composable () -> Unit,
    modifier: Modifier = Modifier,
    text: String? = null,
    tag: String? = null,
    note: String? = null,
    state: NessieMessageState = NessieMessageState.Sent,
    isHighlighted: Boolean = false,
    side: NessieMessageSide = NessieMessageSide.Row,
    reactions: List<NessieReaction> = emptyList(),
    menu: List<List<NessieMenuItem>> = emptyList(),
    onReact: (NessieReaction) -> Unit = {},
    onRetry: (() -> Unit)? = null,
    onAuthor: (() -> Unit)? = null,
    trailing: (@Composable () -> Unit)? = null,
    content: (@Composable ColumnScope.() -> Unit)? = null,
) {
    if (side != NessieMessageSide.Row) {
        NessieTalkRow(side, author, time, avatar, modifier, note, state, isHighlighted, menu) {
            if (text != null) NessieBubble(side == NessieMessageSide.Mine) { NessieText(text) }
            content?.invoke(this)
            MessageFooter(state, onRetry, reactions, onReact)
        }
        return
    }
    val palette = LocalNessiePalette.current
    Row(
        modifier
            .fillMaxWidth()
            .background(if (isHighlighted) palette.accentSoft else Color.Transparent)
            .alpha(if (state == NessieMessageState.Sending) NessieOpacity.disabled else 1f)
            .padding(horizontal = look.margin, vertical = NessieSpace.s8),
        horizontalArrangement = Arrangement.spacedBy(NessieSpace.s12),
        verticalAlignment = Alignment.Top,
    ) {
        avatar()
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(NessieSpace.s4)) {
            FlowRow(
                horizontalArrangement = Arrangement.spacedBy(NessieSpace.s6),
                verticalArrangement = Arrangement.spacedBy(NessieSpace.s2),
                itemVerticalAlignment = Alignment.CenterVertically,
            ) {
                if (onAuthor != null) {
                    NessiePressable(onAuthor, feedback = NessieFeedback.Fade) {
                        NessieText(author, role = NessieTextRole.LabelStrong)
                    }
                } else {
                    NessieText(author, role = NessieTextRole.LabelStrong)
                }
                if (tag != null) NessiePill(tag, outlined = true)
                NessieText(time, role = NessieTextRole.Caption, color = NessieColorRole.InkSubtle)
                if (note != null) NessieText(note, role = NessieTextRole.Caption, color = NessieColorRole.InkSubtle)
            }
            if (text != null) NessieText(text, selectable = true)
            content?.invoke(this)
            MessageFooter(state, onRetry, reactions, onReact)
        }
        if (trailing != null) trailing() else if (menu.isNotEmpty()) NessieMoreButton(menu)
    }
}

/** What went wrong on its way out, and what people answered with. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun MessageFooter(
    state: NessieMessageState,
    onRetry: (() -> Unit)?,
    reactions: List<NessieReaction>,
    onReact: (NessieReaction) -> Unit,
) {
    if (state is NessieMessageState.Failed) {
        FlowRow(
            horizontalArrangement = Arrangement.spacedBy(NessieSpace.s8),
            itemVerticalAlignment = Alignment.CenterVertically,
        ) {
            NessieText(state.message, role = NessieTextRole.Caption, color = NessieColorRole.DangerText)
            if (onRetry != null) NessieLink(LocalNessieStrings.current.retry, onRetry)
        }
    }
    if (reactions.isNotEmpty()) {
        Row(
            Modifier.horizontalScroll(rememberScrollState()),
            horizontalArrangement = Arrangement.spacedBy(NessieSpace.s6),
        ) {
            for (reaction in reactions) NessieReactionChip(reaction, { onReact(reaction) })
        }
    }
}

/** `Day`: the start of a day. `Unread`: where the reader left off. */
enum class NessieTranscriptMark { Day, Unread }

/** A rule across a conversation with a few words on it: “Today”, “New messages”. */
@Composable
fun NessieTranscriptDivider(
    label: String,
    modifier: Modifier = Modifier,
    mark: NessieTranscriptMark = NessieTranscriptMark.Day,
) {
    val palette = LocalNessiePalette.current
    val unread = mark == NessieTranscriptMark.Unread
    // In an open conversation a day is only named; where the reader left off is still ruled.
    val line = if (unread) palette.link else if (look.isOpen) Color.Transparent else palette.divider
    Row(
        modifier
            .fillMaxWidth()
            .padding(horizontal = look.margin, vertical = NessieSpace.s8)
            .semantics(mergeDescendants = true) { heading() },
        horizontalArrangement = Arrangement.spacedBy(NessieSpace.s8),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(Modifier.weight(1f).height(NessieSize.borderWidth).background(line))
        NessieText(
            label,
            role = NessieTextRole.CaptionStrong,
            color = if (unread) NessieColorRole.Link else NessieColorRole.InkSubtle,
        )
        Box(Modifier.weight(1f).height(NessieSize.borderWidth).background(line))
    }
}

/**
 * The line under a message that opens its replies: how many, who, and when the last one came.
 * `title` is the counted phrase (“3 replies”) and `detail` the last-reply time, both translated.
 */
@Composable
fun NessieReplySummary(
    title: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    detail: String? = null,
    unread: Int = 0,
    names: List<String> = emptyList(),
    participants: (@Composable () -> Unit)? = null,
    unreadLabel: String? = null,
) {
    NessiePressable(onClick, modifier.heightIn(min = NessieSize.controlRegular), feedback = NessieFeedback.Fade) {
        Row(
            horizontalArrangement = Arrangement.spacedBy(NessieSpace.s8),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            if (participants != null) {
                participants()
            } else if (names.isNotEmpty()) {
                NessieAvatarStack(names, size = NessieAvatarSize.Xs, limit = 3)
            }
            NessieText(title, role = NessieTextRole.LabelStrong, color = NessieColorRole.Link)
            if (unread > 0) {
                val spokenCount = unreadLabel ?: unread.toString()
                NessieBadge(unread, Modifier.clearAndSetSemantics { contentDescription = spokenCount })
            }
            if (detail != null) {
                NessieText(detail, role = NessieTextRole.Caption, color = NessieColorRole.InkSubtle, maxLines = 1)
            }
        }
    }
}

private const val COMPOSER_LINES = 6

/**
 * Where a conversation is written: a growing text field with at most one action before it and the
 * send button after it. Attachments, notices and suggestions go in `accessory`, above the field.
 * Put it in a `NessieBottomBar`. `trailing` stands in for Send while there is nothing to send;
 * `canSend` overrides the rule that there has to be text, for a message that is only a file.
 * While `isBusy`, the draft stays visible and read-only.
 */
@Composable
fun NessieComposer(
    value: String,
    onValueChange: (String) -> Unit,
    placeholder: String,
    onSend: () -> Unit,
    modifier: Modifier = Modifier,
    isBusy: Boolean = false,
    canSend: Boolean? = null,
    leading: NessieBarAction? = null,
    trailing: NessieBarAction? = null,
    accessory: (@Composable () -> Unit)? = null,
) {
    val palette = LocalNessiePalette.current
    val sendable = canSend ?: value.isNotBlank()
    Column(modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(NessieSpace.s6)) {
        accessory?.invoke()
        Row(
            Modifier
                .fillMaxWidth()
                .background(palette.surfaceRaised, RoundedCornerShape(NessieRadius.xxl))
                .padding(horizontal = NessieSpace.s4),
            horizontalArrangement = Arrangement.spacedBy(NessieSpace.s4),
            verticalAlignment = Alignment.Bottom,
        ) {
            if (leading != null) {
                NessieIconButton(leading.icon, leading.label, leading.onClick, enabled = leading.enabled && !isBusy)
            }
            BasicTextField(
                value = value,
                onValueChange = onValueChange,
                readOnly = isBusy,
                modifier = Modifier.weight(1f),
                textStyle = nessieTextStyle(NessieTextRole.Body).copy(color = palette.ink),
                keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences),
                maxLines = COMPOSER_LINES,
                cursorBrush = SolidColor(palette.link),
            ) { field ->
                Box(
                    Modifier
                        .heightIn(min = NessieSize.touchTarget)
                        .padding(
                            start = if (leading != null) NessieSpace.s0 else NessieSpace.s12,
                            top = NessieSpace.s12,
                            bottom = NessieSpace.s12,
                        ),
                    contentAlignment = Alignment.CenterStart,
                ) {
                    if (value.isEmpty()) NessieText(placeholder, color = NessieColorRole.InkSubtle, maxLines = 1)
                    field()
                }
            }
            if (isBusy) {
                val label = LocalNessieStrings.current.send
                Box(
                    Modifier.size(NessieSize.touchTarget).semantics {
                        contentDescription = label
                        progressBarRangeInfo = ProgressBarRangeInfo.Indeterminate
                    },
                    contentAlignment = Alignment.Center,
                ) {
                    NessieActivityIndicator(palette.inkSubtle)
                }
            } else if (!sendable && trailing != null) {
                NessieIconButton(trailing.icon, trailing.label, trailing.onClick, enabled = trailing.enabled)
            } else {
                NessieIconButton(
                    NessieIconName.Send,
                    LocalNessieStrings.current.send,
                    onSend,
                    variant = NessieIconButtonVariant.Filled,
                    enabled = sendable,
                )
            }
        }
    }
}
