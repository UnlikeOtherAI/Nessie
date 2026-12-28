package works.nessie.ui

import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.Indication
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.InteractionSource
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.text.BasicText
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material3.ripple
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.RectangleShape
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.takeOrElse
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.PlatformTextStyle
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.style.LineHeightStyle
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

private val textStyles: Map<NessieTextRole, TextStyle> = NessieTextRole.entries.associateWith { role ->
    TextStyle(
        fontSize = role.size.sp,
        lineHeight = role.lineHeight.sp,
        fontWeight = role.weight,
        fontFamily = if (role.monospace) FontFamily.Monospace else FontFamily.Default,
    )
}

/** The style of a type role in Nessie's own design. `nessieTextStyle` gives the one in force. */
val NessieTextRole.style: TextStyle get() = textStyles.getValue(this)

/**
 * Every piece of text in a screen: a type role and a colour role. `tint` is a computed colour, such
 * as a tone's text colour, and wins over `color`.
 */
@Composable
fun NessieText(
    text: String,
    modifier: Modifier = Modifier,
    role: NessieTextRole = NessieTextRole.Body,
    color: NessieColorRole = NessieColorRole.Ink,
    tint: Color = Color.Unspecified,
    maxLines: Int = Int.MAX_VALUE,
    overflow: TextOverflow = TextOverflow.Ellipsis,
    textAlign: TextAlign = TextAlign.Unspecified,
    isHeading: Boolean = false,
    tabularNumbers: Boolean = false,
    selectable: Boolean = false,
    fontFamily: FontFamily? = null,
) {
    val palette = LocalNessiePalette.current
    val base = nessieTextStyle(role)
    val style = base.copy(
        color = tint.takeOrElse { palette[color] },
        fontFamily = fontFamily ?: base.fontFamily,
        textAlign = textAlign,
        fontFeatureSettings = if (tabularNumbers) "tnum" else null,
    )
    val semantics = modifier.nessieMargin().let { if (isHeading) it.semantics { heading() } else it }
    if (selectable && !LocalNessieInBubble.current) {
        SelectionContainer(semantics) {
            BasicText(text, style = style, maxLines = maxLines, overflow = overflow)
        }
    } else {
        BasicText(text, semantics, style = style, maxLines = maxLines, overflow = overflow)
    }
}

/** How large an icon is drawn. */
enum class NessieIconSize(val dp: Dp) {
    Sm(NessieSize.iconSm),
    Md(NessieSize.iconMd),
    Lg(NessieSize.iconLg),
    Xl(NessieSize.iconXl),
    Hero(NessieSize.iconHero),
}

internal val iconFont = FontFamily(Font(R.font.nessie_material_icons))

/** One icon from the shared vocabulary. Decorative unless given a label. */
@Composable
fun NessieIcon(
    name: NessieIconName,
    modifier: Modifier = Modifier,
    size: NessieIconSize = NessieIconSize.Md,
    color: NessieColorRole = NessieColorRole.Ink,
    tint: Color = Color.Unspecified,
    label: String? = null,
) = NessieIcon(name, size.dp, tint.takeOrElse { LocalNessiePalette.current[color] }, modifier, label)

/** The icon at an exact size, where it stands in a line of text and has to match its letters. */
@Composable
fun NessieIcon(
    name: NessieIconName,
    points: Dp,
    tint: Color,
    modifier: Modifier = Modifier,
    label: String? = null,
) {
    val glyph = remember(name) { String(Character.toChars(name.glyph)) }
    // An icon is a measurement, not text: it does not grow with the reader's text size.
    val fontSize = with(LocalDensity.current) { points.toSp() }
    val style = TextStyle(
        color = tint,
        fontSize = fontSize,
        lineHeight = fontSize,
        fontFamily = iconFont,
        platformStyle = PlatformTextStyle(includeFontPadding = false),
        lineHeightStyle = LineHeightStyle(LineHeightStyle.Alignment.Center, LineHeightStyle.Trim.None),
    )
    Box(
        modifier
            .size(points)
            .clearAndSetSemantics {
                if (label != null) {
                    contentDescription = label
                    role = Role.Image
                }
            },
        contentAlignment = Alignment.Center,
    ) {
        BasicText(glyph, style = style, maxLines = 1, softWrap = false)
    }
}

/** `Highlight` for a row, a card, a tile; `Fade` for an icon, a link, a chip. */
enum class NessieFeedback { Highlight, Fade }

/** The opacity press feedback gives a view: dimmed while disabled, and while pressed when it fades. */
@Composable
internal fun pressAlpha(interaction: InteractionSource, feedback: NessieFeedback, enabled: Boolean): Float {
    val pressed by interaction.collectIsPressedAsState()
    return when {
        !enabled -> NessieOpacity.disabled
        feedback == NessieFeedback.Fade && pressed -> NessieOpacity.pressed
        else -> 1f
    }
}

/** The ripple of a `Highlight` press, or nothing for a `Fade` one. */
@Composable
internal fun pressIndication(feedback: NessieFeedback): Indication? =
    if (feedback == NessieFeedback.Highlight) ripple(color = LocalNessiePalette.current.ink) else null

/** Press feedback for every tappable area: a ripple for a highlight, or a fade. */
@Composable
fun NessiePressable(
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    feedback: NessieFeedback = NessieFeedback.Highlight,
    enabled: Boolean = true,
    role: Role = Role.Button,
    label: String? = null,
    isSelected: Boolean? = null,
    contentAlignment: Alignment = Alignment.CenterStart,
    content: @Composable BoxScope.() -> Unit,
) {
    val interaction = remember { MutableInteractionSource() }
    Box(
        modifier
            .alpha(pressAlpha(interaction, feedback, enabled))
            .clickable(
                interactionSource = interaction,
                indication = pressIndication(feedback),
                enabled = enabled,
                role = role,
                onClick = onClick,
            )
            .semantics {
                if (label != null) contentDescription = label
                if (isSelected != null) selected = isSelected
            },
        contentAlignment = contentAlignment,
        content = content,
    )
}

/** Lifts a floating surface off the page. */
fun Modifier.nessieElevation(step: NessieElevation, shape: Shape = RectangleShape): Modifier =
    shadow(step.dp, shape, clip = false)

/** A hairline between rows or regions. Depth on a page comes from these and from spacing, never from nested cards. */
@Composable
fun NessieDivider(modifier: Modifier = Modifier, inset: Dp = 0.dp) {
    Box(
        modifier
            .padding(start = inset)
            .fillMaxWidth()
            .height(NessieSize.borderWidth)
            .background(LocalNessiePalette.current.divider),
    )
}

/** Internal: the small turning arc of work in progress, in a given colour. */
@Composable
internal fun NessieActivityIndicator(color: Color, modifier: Modifier = Modifier, diameter: Dp = NessieSize.iconMd) {
    val transition = rememberInfiniteTransition(label = "activity")
    val angle by transition.animateFloat(
        initialValue = 0f,
        targetValue = FULL_TURN,
        animationSpec = infiniteRepeatable(tween(NessieMotion.slow * 3, easing = LinearEasing)),
        label = "angle",
    )
    Canvas(modifier.size(diameter)) {
        val stroke = (NessieSize.borderWidth * 2).toPx()
        drawArc(
            color = color,
            startAngle = angle,
            sweepAngle = FULL_TURN * 0.75f,
            useCenter = false,
            topLeft = Offset(stroke / 2, stroke / 2),
            size = Size(size.width - stroke, size.height - stroke),
            style = Stroke(stroke, cap = StrokeCap.Round),
        )
    }
}

private const val FULL_TURN = 360f
