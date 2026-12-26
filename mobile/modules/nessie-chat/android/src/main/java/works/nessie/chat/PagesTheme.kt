package works.nessie.chat

import android.content.res.Configuration
import android.view.ContextThemeWrapper
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalResources
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.ui.graphics.compositeOver
import works.nessie.family.ui.FamAppearance
import works.nessie.ui.*

internal val LocalPagePalette = compositionLocalOf<Map<String, String>> { emptyMap() }

private val accentRoles = mapOf(
    NessieColorRole.Accent to "accent", NessieColorRole.OnAccent to "onAccent", NessieColorRole.Link to "accent",
)

/** What a page has beyond the shell's own colours, as in `ConversationAppearance.swift`. */
private val contentRoles = mapOf(
    NessieColorRole.SurfacePressed to "controlPressed",
    NessieColorRole.InkMuted to "textMuted", NessieColorRole.InkSubtle to "textMuted",
    NessieColorRole.Divider to "divider",
    NessieColorRole.Accent to "contentAccent", NessieColorRole.OnAccent to "contentOnAccent",
    NessieColorRole.AccentSoft to "contentSelection", NessieColorRole.Link to "link",
    NessieColorRole.DangerText to "danger", NessieColorRole.WarningText to "warning",
)

/**
 * Keep the three scopes independent. A team can choose light pages and a dark navigation bar.
 * Nessie Family draws with a whole theme of its own ([FamilyLook]) in place of the palette's.
 */
@Composable
internal fun PagesTheme(copy: PageCopy, palette: Map<String, String>, content: @Composable () -> Unit) {
    val system = nessieSystemTheme()
    val width = LocalConfiguration.current.screenWidthDp
    val family = remember(palette, width) { FamilyLook.of(palette, width) }
    val theme = family?.theme ?: remember(palette, system) {
        fun scope(background: String, text: String, roles: Map<NessieColorRole, String>): NessiePalette {
            val dark = palette[background]?.let(NessieColor::isDarkSurface) ?: system.content.isDark
            val base = if (dark) NessieThemes.dark.content else NessieThemes.light.content
            return base.applying(buildMap {
                palette[background]?.let { put(NessieColorRole.Surface, it) }
                // Rows of a list column stand on the navigation itself, not on cards.
                if (background == "list") palette[background]?.let { put(NessieColorRole.SurfaceSunken, it) }
                palette[text]?.let { put(NessieColorRole.Ink, it) }
                for ((role, name) in roles) palette[name]?.let { put(role, it) }
            })
        }
        fun page(): NessiePalette = scope("surface", "text", accentRoles + contentRoles).let { scope ->
            // The web lays this one over the page. Sheets and floating bars wear it here, and nothing may show through.
            val raised = palette["controlSurface"]?.let(NessieColor::css) ?: return@let scope
            scope.copy(surfaceRaised = raised.compositeOver(scope.surface))
        }
        if (palette.isEmpty()) system else NessieThemeSpec(
            content = page(),
            navigation = scope("list", "ink", accentRoles + (NessieColorRole.InkMuted to "muted")),
            bar = scope("rail", "railInk", accentRoles),
        )
    }
    val strings = remember(copy) {
        NessieStrings(back = copy("Back"), retry = copy("Try again"), loading = copy("Loading…"),
            cancel = copy("Cancel"), done = copy("Done"), close = copy("Close"), clear = copy("Clear"),
            search = copy("Search"), more = copy("More"), next = copy("Next"), previous = copy("Previous"),
            loadMore = copy("Load more"), required = copy("Required"), remove = copy("Remove"),
            saving = copy("Saving…"), saved = copy("Saved"), saveFailed = copy("ui.saveFailed"),
            show = copy("ui.show"), hide = copy("ui.hide"), send = copy("Send"),
            decrease = copy("ui.decrease"), increase = copy("ui.increase"),
            hue = copy("ui.hue"), saturation = copy("ui.saturation"), lightness = copy("ui.lightness"),
            hexColour = copy("ui.hexColour"), invalidColour = copy("ui.invalidColour"),
            pictureFailed = copy("ui.pictureFailed"),
            pageOf = copy("Page %1\$lld of %2\$lld").replace("lld", "d"))
    }
    // Material supplies sheet dismissal and accessibility actions from Android resources.
    // Scope their locale to this page without changing the Activity.
    val context = LocalContext.current
    val configuration = LocalConfiguration.current
    val localized = remember(copy.locale, context, configuration) {
        if (configuration.locales[0] == copy.locale || copy.launch) context
        else ContextThemeWrapper(context, 0).apply {
            applyOverrideConfiguration(Configuration().apply { setLocale(copy.locale) })
        }
    }
    // The person's own text size, on top of the device's: the web's 14 and 18 points to its 16.
    val textScale = when (palette["textSize"]) { "small" -> 0.875f; "large" -> 1.125f; else -> 1f }
    CompositionLocalProvider(
        LocalPagePalette provides palette,
        LocalContext provides localized,
        LocalResources provides localized.resources,
        LocalConfiguration provides localized.resources.configuration,
    ) {
        if (family == null) NessieTheme(theme, strings, textScale, content)
        else NessieTheme(theme, strings, textScale * family.view.scale) {
            FamAppearance(family.palette, family.view, content)
        }
    }
}
