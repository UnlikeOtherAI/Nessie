package works.nessie.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.indication
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.FlowRowScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.sizeIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.style.TextAlign

/**
 * `Primary`: the one action a screen is for; accent fill; at most one per screen or sheet.
 * `Secondary`: any other action; bordered. `Tinted`: an action that belongs to the thing beside it.
 * `Plain`: an action inside running content; text only.
 */
enum class NessieButtonVariant { Primary, Secondary, Tinted, Plain }

enum class NessieButtonSize { Regular, Compact }

/** A button with a title, an optional icon and a busy state. `fullWidth` fills the width it is given. */
@Composable
fun NessieButton(
    title: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    icon: NessieIconName? = null,
    variant: NessieButtonVariant = NessieButtonVariant.Secondary,
    size: NessieButtonSize = NessieButtonSize.Regular,
    destructive: Boolean = false,
    fullWidth: Boolean = false,
    isLoading: Boolean = false,
    enabled: Boolean = true,
) {
    val palette = LocalNessiePalette.current
    val strings = LocalNessieStrings.current
    val compact = size == NessieButtonSize.Compact
    val foreground = when {
        variant == NessieButtonVariant.Primary -> palette.onAccent
        destructive -> palette.dangerText
        variant == NessieButtonVariant.Secondary -> palette.ink
        else -> palette.link
    }
    val fill = when (variant) {
        NessieButtonVariant.Primary -> if (destructive) palette.danger else palette.accent
        NessieButtonVariant.Secondary -> if (look.isOpen) palette.surfaceRaised else palette.surface
        NessieButtonVariant.Tinted -> if (destructive) palette.dangerSoft else palette.accentSoft
        NessieButtonVariant.Plain -> Color.Transparent
    }
    val feedback = if (variant == NessieButtonVariant.Secondary) NessieFeedback.Highlight else NessieFeedback.Fade
    val shape = RoundedCornerShape(look.controlRadius)
    val interaction = remember { MutableInteractionSource() }
    val width = if (fullWidth) Modifier.fillMaxWidth() else Modifier
    // The touch target is the outer box; the ripple stays inside the button's own shape.
    Box(
        modifier
            .nessieMargin()
            .then(width)
            .heightIn(min = NessieSize.touchTarget)
            .alpha(pressAlpha(interaction, feedback, enabled))
            .clickable(
                interactionSource = interaction,
                indication = null,
                enabled = enabled && !isLoading,
                role = Role.Button,
                onClick = onClick,
            )
            .semantics(mergeDescendants = true) {
                contentDescription = title
                if (isLoading) stateDescription = strings.loading
            },
        contentAlignment = Alignment.Center,
    ) {
        Row(
            width
                .heightIn(min = if (compact) NessieSize.controlCompact else NessieSize.controlRegular)
                .clip(shape)
                .background(fill)
                .then(
                    if (variant == NessieButtonVariant.Secondary && !look.isOpen) {
                        Modifier.border(NessieSize.borderWidth, palette.border, shape)
                    } else {
                        Modifier
                    },
                )
                .indication(interaction, pressIndication(feedback))
                .padding(horizontal = if (variant == NessieButtonVariant.Plain) NessieSpace.s4 else NessieSpace.s16),
            horizontalArrangement = Arrangement.spacedBy(NessieSpace.s8, Alignment.CenterHorizontally),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            if (isLoading) {
                NessieActivityIndicator(foreground, diameter = NessieSize.iconSm)
            } else if (icon != null) {
                NessieIcon(icon, size = NessieIconSize.Sm, tint = foreground)
            }
            NessieText(
                title,
                role = if (compact) NessieTextRole.LabelStrong else NessieTextRole.BodyStrong,
                tint = foreground,
                textAlign = TextAlign.Center,
            )
        }
    }
}

/** A text action inside running content: “Open in browser”, “Show all”. */
@Composable
fun NessieLink(
    title: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    icon: NessieIconName? = null,
    destructive: Boolean = false,
) {
    val palette = LocalNessiePalette.current
    val tint = if (destructive) palette.dangerText else palette.link
    NessiePressable(
        onClick,
        modifier.nessieMargin().heightIn(min = NessieSize.touchTarget),
        feedback = NessieFeedback.Fade,
    ) {
        Row(
            horizontalArrangement = Arrangement.spacedBy(NessieSpace.s4),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            NessieText(title, role = NessieTextRole.LabelStrong, tint = tint)
            if (icon != null) NessieIcon(icon, size = NessieIconSize.Sm, tint = tint)
        }
    }
}

/**
 * Two or three buttons that decide one thing. They sit side by side and wrap when the column is
 * narrow or the text is large. Put the action that goes ahead first. Buttons that share the row
 * equally take `Modifier.weight(1f)` and `fullWidth`.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun NessieButtonRow(modifier: Modifier = Modifier, content: @Composable FlowRowScope.() -> Unit) {
    FlowRow(
        modifier.nessieMargin(),
        horizontalArrangement = Arrangement.spacedBy(NessieSpace.s8),
        verticalArrangement = Arrangement.spacedBy(NessieSpace.s8),
        content = content,
    )
}

/**
 * `Plain`: the icon alone, for bars, rows and toolbars. `Tinted`: on a soft disc, for an action that
 * belongs to the content beside it. `Filled`: on an accent disc, for Send or the one action of a compact control.
 */
enum class NessieIconButtonVariant { Plain, Tinted, Filled }

/** A button that is only an icon. It always has a spoken label and a full-size touch target. */
@Composable
fun NessieIconButton(
    icon: NessieIconName,
    label: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    variant: NessieIconButtonVariant = NessieIconButtonVariant.Plain,
    size: NessieButtonSize = NessieButtonSize.Regular,
    badge: Int = 0,
    enabled: Boolean = true,
) {
    val palette = LocalNessiePalette.current
    val compact = size == NessieButtonSize.Compact
    val foreground = when (variant) {
        NessieIconButtonVariant.Plain -> palette.ink
        NessieIconButtonVariant.Tinted -> palette.link
        NessieIconButtonVariant.Filled -> palette.onAccent
    }
    val fill = when (variant) {
        NessieIconButtonVariant.Plain -> Color.Transparent
        NessieIconButtonVariant.Tinted -> palette.accentSoft
        NessieIconButtonVariant.Filled -> palette.accent
    }
    NessiePressable(
        onClick,
        modifier.sizeIn(minWidth = NessieSize.touchTarget, minHeight = NessieSize.touchTarget),
        feedback = NessieFeedback.Fade,
        enabled = enabled,
        label = label,
        contentAlignment = Alignment.Center,
    ) {
        Box(
            Modifier
                .size(if (compact) NessieSize.avatarSm else NessieSize.controlCompact)
                .background(fill, CircleShape),
            contentAlignment = Alignment.Center,
        ) {
            NessieIcon(icon, size = if (compact) NessieIconSize.Md else NessieIconSize.Lg, tint = foreground)
        }
        if (badge > 0) {
            NessieBadge(badge, Modifier.align(Alignment.TopEnd).padding(top = NessieSpace.s2))
        }
    }
}

/** The floating action of a list: compose, add. One per screen, bottom trailing, above the tab bar. */
@Composable
fun NessieFAB(
    icon: NessieIconName,
    label: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    title: String? = null,
) {
    val palette = LocalNessiePalette.current
    val shape = RoundedCornerShape(if (title != null) NessieRadius.full else NessieRadius.xl)
    NessiePressable(
        onClick,
        modifier.nessieElevation(NessieElevation.Floating, shape),
        feedback = NessieFeedback.Fade,
        label = label,
    ) {
        Row(
            Modifier
                .background(palette.accent, shape)
                .sizeIn(minWidth = NessieSize.fab, minHeight = NessieSize.fab)
                .padding(horizontal = if (title != null) NessieSpace.s20 else NessieSpace.s0),
            horizontalArrangement = Arrangement.spacedBy(NessieSpace.s8, Alignment.CenterHorizontally),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            NessieIcon(icon, size = NessieIconSize.Lg, tint = palette.onAccent)
            if (title != null) NessieText(title, role = NessieTextRole.BodyStrong, tint = palette.onAccent)
        }
    }
}
