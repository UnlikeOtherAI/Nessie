package works.nessie.ui

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.ColorScheme
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.ReadOnlyComposable
import androidx.compose.runtime.remember
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color

/** Where a view is drawn. Each scope has its own palette, so a dark menu can sit beside a light page. */
enum class NessieScopeKind { Content, Navigation, Bar }

/** What a status means. Components map a tone to a palette's colours; a screen never picks the colours itself. */
enum class NessieTone { Neutral, Accent, Info, Success, Warning, Danger }

/**
 * `Plain`: the page colour, for lists, conversations, reading. `Grouped`: the recessed colour
 * sections and cards stand out from.
 */
enum class NessieScreenSurface { Plain, Grouped }

/** The fill that carries the tone: a dot, a bar, a filled button. */
fun NessiePalette.toneFill(tone: NessieTone): Color = when (tone) {
    NessieTone.Neutral -> inkSubtle
    NessieTone.Accent -> accent
    NessieTone.Info -> info
    NessieTone.Success -> success
    NessieTone.Warning -> warning
    NessieTone.Danger -> danger
}

/** The tint behind toned text: a pill, a notice. */
fun NessiePalette.toneSoft(tone: NessieTone): Color = when (tone) {
    NessieTone.Neutral -> surfaceRaised
    NessieTone.Accent -> accentSoft
    NessieTone.Info -> infoSoft
    NessieTone.Success -> successSoft
    NessieTone.Warning -> warningSoft
    NessieTone.Danger -> dangerSoft
}

/** Text in the tone, readable on `toneSoft` and on the surface. */
fun NessiePalette.toneText(tone: NessieTone): Color = when (tone) {
    NessieTone.Neutral -> inkMuted
    NessieTone.Accent -> link
    NessieTone.Info -> infoText
    NessieTone.Success -> successText
    NessieTone.Warning -> warningText
    NessieTone.Danger -> dangerText
}

/** The icon that says the tone without colour. */
val NessieTone.icon: NessieIconName
    get() = when (this) {
        NessieTone.Success -> NessieIconName.CheckCircle
        NessieTone.Warning -> NessieIconName.Warning
        NessieTone.Danger -> NessieIconName.Error
        else -> NessieIconName.Info
    }

/** The palette a theme gives a scope. */
fun NessieThemeSpec.palette(scope: NessieScopeKind): NessiePalette = when (scope) {
    NessieScopeKind.Content -> content
    NessieScopeKind.Navigation -> navigation
    NessieScopeKind.Bar -> bar
}

val LocalNessieTheme = staticCompositionLocalOf { NessieThemes.light }
val LocalNessiePalette = staticCompositionLocalOf { NessieThemes.light.content }
val LocalNessieScope = staticCompositionLocalOf { NessieScopeKind.Content }
val LocalNessieStrings = staticCompositionLocalOf { NessieStrings() }

/** The surface of the screen a view sits on, so a section knows what it has to stand out from. */
internal val LocalNessieScreenSurface = staticCompositionLocalOf { NessieScreenSurface.Plain }

/** What is in force where a view is drawn. Components read `palette`; a screen reads `theme` only to switch scope. */
object NessieTheme {
    val theme: NessieThemeSpec
        @Composable @ReadOnlyComposable get() = LocalNessieTheme.current

    /** The palette of the scope this view is drawn in. */
    val palette: NessiePalette
        @Composable @ReadOnlyComposable get() = LocalNessiePalette.current

    /** How the product shapes its components, for a host that lays out rows the library has no view of. */
    val look: NessieLook
        @Composable @ReadOnlyComposable get() = LocalNessieTheme.current.look
    val scope: NessieScopeKind
        @Composable @ReadOnlyComposable get() = LocalNessieScope.current
    val strings: NessieStrings
        @Composable @ReadOnlyComposable get() = LocalNessieStrings.current
}

/** The built-in theme for the system's appearance. */
@Composable
@ReadOnlyComposable
fun nessieSystemTheme(): NessieThemeSpec = if (isSystemInDarkTheme()) NessieThemes.dark else NessieThemes.light

/** Gives everything inside it a theme and the host's words, starting in the work-surface scope. */
@Composable
fun NessieTheme(
    theme: NessieThemeSpec = nessieSystemTheme(),
    strings: NessieStrings = NessieStrings(),
    content: @Composable () -> Unit,
) {
    CompositionLocalProvider(
        LocalNessieTheme provides theme,
        LocalNessieStrings provides strings,
        LocalNessieScreenSurface provides NessieScreenSurface.Plain,
    ) {
        NessieScope(NessieScopeKind.Content, content)
    }
}

/** Draws everything inside it with another scope's palette. */
@Composable
fun NessieScope(scope: NessieScopeKind, content: @Composable () -> Unit) {
    val palette = LocalNessieTheme.current.palette(scope)
    // Material 3 draws the system-shaped parts (sheets, menus, switches), so it gets the same colours.
    val colors = remember(palette) { palette.materialColors() }
    MaterialTheme(colorScheme = colors) {
        CompositionLocalProvider(
            LocalNessieScope provides scope,
            LocalNessiePalette provides palette,
            LocalContentColor provides palette.ink,
            content = content,
        )
    }
}

private fun NessiePalette.materialColors(): ColorScheme {
    val base = if (isDark) darkColorScheme() else lightColorScheme()
    return base.copy(
        primary = accent,
        onPrimary = onAccent,
        primaryContainer = accentSoft,
        onPrimaryContainer = link,
        inversePrimary = accentSoft,
        secondary = accent,
        onSecondary = onAccent,
        secondaryContainer = accentSoft,
        onSecondaryContainer = ink,
        tertiary = info,
        onTertiary = onAccent,
        tertiaryContainer = infoSoft,
        onTertiaryContainer = infoText,
        background = surface,
        onBackground = ink,
        surface = surface,
        onSurface = ink,
        surfaceVariant = surfaceRaised,
        onSurfaceVariant = inkMuted,
        surfaceTint = accent,
        inverseSurface = ink,
        inverseOnSurface = surface,
        error = danger,
        onError = onAccent,
        errorContainer = dangerSoft,
        onErrorContainer = dangerText,
        outline = borderStrong,
        outlineVariant = border,
        scrim = scrim,
        surfaceBright = surface,
        surfaceDim = surfaceSunken,
        surfaceContainer = surfaceRaised,
        surfaceContainerHigh = surfaceRaised,
        surfaceContainerHighest = surfaceSunken,
        surfaceContainerLow = surface,
        surfaceContainerLowest = surface,
    )
}
