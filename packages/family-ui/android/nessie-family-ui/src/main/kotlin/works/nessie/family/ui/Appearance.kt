package works.nessie.family.ui

import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.text.BasicText
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.ReadOnlyComposable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import works.nessie.ui.NessieLook
import works.nessie.ui.NessieTextRole
import works.nessie.ui.NessieThemeSpec
import works.nessie.ui.NessieThemes
import java.text.DateFormat
import java.text.SimpleDateFormat
import java.util.Locale

val LocalFamPalette = staticCompositionLocalOf { FamPalette.day }

/** Who is looking. */
val LocalFamView = staticCompositionLocalOf { FamView.GrownUp }

/** Inter, which ships with the library. */
val FamFont = FontFamily(
    Font(R.font.inter_400, FontWeight.W400),
    Font(R.font.inter_500, FontWeight.W500),
    Font(R.font.inter_600, FontWeight.W600),
)

private val typeStyles: Map<FamType, TextStyle> = FamType.entries.associateWith { type ->
    TextStyle(
        fontFamily = FamFont, fontSize = type.size.sp, lineHeight = type.line.sp, fontWeight = type.weight,
        letterSpacing = type.tracking.em,
    )
}

val FamType.style: TextStyle get() = typeStyles.getValue(this)

/** The shared components' type roles as the family sets them. */
private val sharedFonts: Map<NessieTextRole, TextStyle> = mapOf(
    NessieTextRole.Display to FamType.Title.style,
    NessieTextRole.Title to FamType.Lead.style,
    NessieTextRole.Heading to FamType.Section.style,
    NessieTextRole.Body to FamType.Body.style,
    NessieTextRole.BodyStrong to FamType.Item.style,
    NessieTextRole.Label to FamType.Note.style,
    NessieTextRole.LabelStrong to FamType.Strong.style,
    NessieTextRole.Footnote to FamType.Note.style,
    NessieTextRole.Caption to FamType.Small.style,
    NessieTextRole.CaptionStrong to FamType.Small.style.copy(fontWeight = FontWeight.W600),
    NessieTextRole.Micro to FamType.Tab.style,
)

/**
 * The family's design for the shared components: their colours and their shape. `people` is each
 * person's own colour, by name; `isWide` is a screen with room for a wider margin.
 */
fun FamPalette.theme(people: Map<String, Color> = emptyMap(), isWide: Boolean = false): NessieThemeSpec {
    val colours = (if (isDark) NessieThemes.dark else NessieThemes.light).content.copy(
        isDark = isDark, surface = page, surfaceSunken = page, surfaceRaised = surface, surfacePressed = pressed,
        ink = ink, inkMuted = inkMuted, inkSubtle = inkMuted, border = line, borderStrong = mark, divider = line,
        accent = action, onAccent = onAction, accentSoft = actionSoft, link = link,
        success = good, successText = good, successSoft = goodSoft,
        warning = alert, warningText = alert, warningSoft = alertSoft,
        danger = danger, dangerText = danger, dangerSoft = dangerSoft,
        info = inkMuted, infoText = ink, infoSoft = surface, scrim = scrim,
    )
    val look = NessieLook(
        isOpen = true, cardRadius = FamRadius.field, controlRadius = FamRadius.button, sheetRadius = FamRadius.tile,
        bubbleRadius = FamRadius.bubble, margin = if (isWide) FamSpace.page * 2 else FamSpace.page,
        fonts = sharedFonts, people = people,
    )
    return NessieThemeSpec(content = colours, navigation = colours, bar = colours, look = look)
}

/**
 * Gives everything inside it the family's own parts. The host puts it inside its own `NessieTheme`, with
 * `FamPalette.theme` for the shared components and `FamView.scale` in its text size: a child reads the same
 * screens a step larger, a young child two, in every sheet and menu too, and every measure that follows the
 * text follows with it.
 */
@Composable
fun FamAppearance(palette: FamPalette, view: FamView = FamView.GrownUp, content: @Composable () -> Unit) {
    CompositionLocalProvider(LocalFamPalette provides palette, LocalFamView provides view, content = content)
}

/** Whether a time in this language says which half of the day it is in: "10:53 AM". */
fun famHasLongTimes(locale: Locale): Boolean =
    (DateFormat.getTimeInstance(DateFormat.SHORT, locale) as? SimpleDateFormat)?.toPattern()?.contains('a') == true

/** The column an entry's times stand in. */
internal val timeWidth: Dp
    @Composable @ReadOnlyComposable get() =
        (if (famHasLongTimes(LocalConfiguration.current.locales[0])) FamSize.timeLong else FamSize.time) * unit

/** How much larger than usual the reader's text is, for a measure that follows it. */
internal val unit: Float
    @Composable @ReadOnlyComposable get() = LocalDensity.current.fontScale

/** Every piece of text in a family part goes through this. */
@Composable
fun FamText(
    text: String,
    type: FamType,
    modifier: Modifier = Modifier,
    colour: Color = LocalFamPalette.current.ink,
    weight: FontWeight? = null,
    align: TextAlign = TextAlign.Unspecified,
    maxLines: Int = Int.MAX_VALUE,
    isStruck: Boolean = false,
    isNumbers: Boolean = false,
    isHeading: Boolean = false,
) {
    BasicText(
        text,
        if (isHeading) modifier.semantics { heading() } else modifier,
        style = type.style.copy(
            color = colour, fontWeight = weight ?: type.weight, textAlign = align,
            textDecoration = if (isStruck) TextDecoration.LineThrough else null,
            fontFeatureSettings = if (isNumbers) "tnum" else null,
        ),
        maxLines = maxLines, overflow = TextOverflow.Ellipsis,
    )
}

/**
 * A surface that darkens a little under a finger. `spread` lets the pressed ground reach a little
 * beyond the words, for a row with no edge. With a `label` that alone is spoken.
 */
@Composable
internal fun FamPress(
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    radius: Dp = FamRadius.button,
    spread: Dp = 0.dp,
    label: String? = null,
    content: @Composable BoxScope.() -> Unit,
) {
    val palette = LocalFamPalette.current
    val touch = remember { MutableInteractionSource() }
    val pressed by touch.collectIsPressedAsState()
    Box(
        modifier
            .drawBehind {
                if (pressed) {
                    drawRoundRect(
                        palette.pressed, Offset(-spread.toPx(), 0f),
                        Size(size.width + spread.toPx() * 2, size.height), CornerRadius(radius.toPx()),
                    )
                }
            }
            .clickable(touch, indication = null, role = Role.Button, onClick = onClick)
            .semantics { if (label != null) contentDescription = label },
        contentAlignment = Alignment.CenterStart,
    ) {
        Box(if (label != null) Modifier.clearAndSetSemantics {} else Modifier, content = content)
    }
}

/** The same without a ground of its own: it fades under a finger. */
@Composable
internal fun FamFade(
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
    role: Role = Role.Button,
    label: String? = null,
    content: @Composable BoxScope.() -> Unit,
) {
    val touch = remember { MutableInteractionSource() }
    val pressed by touch.collectIsPressedAsState()
    Box(
        modifier
            .alpha(if (!enabled) 0.5f else if (pressed) 0.6f else 1f)
            .clickable(touch, indication = null, enabled = enabled, role = role, onClick = onClick)
            .semantics { if (label != null) contentDescription = label },
        contentAlignment = Alignment.Center,
    ) {
        Box(if (label != null) Modifier.clearAndSetSemantics {} else Modifier, contentAlignment = Alignment.Center) {
            content()
        }
    }
}
