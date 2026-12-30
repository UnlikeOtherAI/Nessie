package works.nessie.chat

import androidx.compose.foundation.background
import androidx.compose.foundation.text.BasicText
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.PlatformTextStyle
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.LineHeightStyle
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.sp
import works.nessie.ui.NessieColor
import works.nessie.ui.NessieTheme

/**
 * T3 Code's own colours, letters and measurements. A coding session is drawn as T3 draws it, so its screens take
 * these instead of the app's theme (`docs/standards/mobile-design-system.md`, "Coding sessions"). The values are
 * those of T3's mobile app; `ios/T3/T3Look.swift` holds the same table.
 */
internal enum class T3Ink(private val light: String, private val dark: String) {
    Screen("#fcfcfc", "#0a0a0a"),
    Card("#ffffff", "#111111"),
    Code("#ffffff", "#111111"),
    Grouped("#f4f4f5", "#1a1b1b"),
    Foreground("#27272a", "#f5f5f5"),
    Muted("#6f6f79", "#838383"),
    Tertiary("#71717b", "#818181"),
    Border("#e4e4e7", "#191919"),
    Hairline("rgba(228,228,231,0.7)", "rgba(25,25,25,0.7)"),
    Primary("#1b4ed8", "#346bf1"),
    OnPrimary("#ffffff", "#ffffff"),
    Link("#1b4ed8", "#3b70f1"),
    // T3's thread accent at its 5:1 contrast on the default chat and bubble surfaces.
    ThreadLink("#00726e", "#009c96"),
    File("#0096af", "#0096af"),
    Warning("#bb4d00", "#ffb900"),
    Danger("#c10007", "#ff6467"),
    DangerSoft("#fcebec", "#301214"),
    Failure("#e11d48", "#e11d48"),
    Bubble("#efeff1", "#161616"),
    BubbleInk("#27272a", "#f5f5f5"),
    BubbleMuted("rgba(39,39,42,0.78)", "rgba(245,245,245,0.78)"),
    Composer("rgba(244,244,245,0.94)", "rgba(26,27,27,0.9)"),
    ComposerEdge("rgba(228,228,231,0.8)", "rgba(25,25,25,0.8)"),
    Badge("#e4e4e7", "#454545"),
    BadgeInk("#171717", "#ffffff"),
    Sky("#0284c7", "#38bdf8"),
    Emerald("#047857", "#6ee7b7"),
    Indigo("#4f46e5", "#a5b4fc"),
    Fuchsia("#c026d3", "#e879f9"),
    Rose("#e11d48", "#fb7185");

    private val day = requireNotNull(NessieColor.css(light))
    private val night = requireNotNull(NessieColor.css(dark))

    val color: Color
        @Composable get() = of(LocalT3Dark.current)

    fun of(dark: Boolean): Color = if (dark) night else day
}

/** T3's type scale: the size of the letters and the height of their line. */
internal enum class T3Size(val letters: TextUnit, val line: TextUnit) {
    Micro(11.sp, 14.sp), Tiny(12.sp, 16.sp), Small(13.sp, 17.sp), Label(14.sp, 19.sp), Body(16.sp, 23.sp),
    Title(18.sp, 23.sp),
}

internal val LocalT3Dark = staticCompositionLocalOf { false }

/** The font T3 brings to Android. */
internal val t3Sans = FontFamily(
    Font(R.font.dm_sans_regular, FontWeight.Normal), Font(R.font.dm_sans_medium, FontWeight.Medium),
    Font(R.font.dm_sans_bold, FontWeight.Bold),
)

internal fun t3Style(
    letters: TextUnit, line: TextUnit, weight: FontWeight = FontWeight.Normal, mono: Boolean = false,
) = TextStyle(
    fontSize = letters, lineHeight = line, fontWeight = weight,
    fontFamily = if (mono) FontFamily.Monospace else t3Sans,
    platformStyle = PlatformTextStyle(includeFontPadding = false),
    lineHeightStyle = LineHeightStyle(LineHeightStyle.Alignment.Center, LineHeightStyle.Trim.None),
)

/** Gives the views inside T3's look, in the light or dark form of the app's own theme. */
@Composable
internal fun T3Surface(content: @Composable () -> Unit) {
    CompositionLocalProvider(LocalT3Dark provides NessieTheme.palette.isDark, content = content)
}

@Composable
internal fun T3Text(
    text: String,
    modifier: Modifier = Modifier,
    size: T3Size = T3Size.Label,
    weight: FontWeight = FontWeight.Normal,
    ink: T3Ink = T3Ink.Foreground,
    tint: Color? = null,
    mono: Boolean = false,
    maxLines: Int = Int.MAX_VALUE,
    align: TextAlign = TextAlign.Unspecified,
    digits: Boolean = false,
) {
    T3Text(AnnotatedString(text), modifier, size, weight, ink, tint, mono, maxLines, align, digits)
}

@Composable
internal fun T3Text(
    text: AnnotatedString,
    modifier: Modifier = Modifier,
    size: T3Size = T3Size.Label,
    weight: FontWeight = FontWeight.Normal,
    ink: T3Ink = T3Ink.Foreground,
    tint: Color? = null,
    mono: Boolean = false,
    maxLines: Int = Int.MAX_VALUE,
    align: TextAlign = TextAlign.Unspecified,
    digits: Boolean = false,
) {
    BasicText(
        text, modifier, maxLines = maxLines, overflow = TextOverflow.Ellipsis,
        style = t3Style(size.letters, size.line, weight, mono).copy(
            color = tint ?: ink.color, textAlign = align, fontFeatureSettings = if (digits) "tnum" else null,
        ),
    )
}

@Composable
internal fun Modifier.t3Fill(ink: T3Ink): Modifier = background(ink.color)
