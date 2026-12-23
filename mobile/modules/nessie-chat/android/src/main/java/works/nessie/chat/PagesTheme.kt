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
import works.nessie.ui.*

internal val LocalPagePalette = compositionLocalOf<Map<String, String>> { emptyMap() }

/**
 * Keep the three scopes independent. A team can choose light pages and a dark navigation bar.
 * `spec` is a whole theme of the host's own (Nessie Family's), used in place of the palette's.
 */
@Composable
internal fun PagesTheme(
    copy: PageCopy, palette: Map<String, String>, spec: NessieThemeSpec? = null, content: @Composable () -> Unit,
) {
    val system = nessieSystemTheme()
    val theme = spec ?: remember(palette, system) {
        fun scope(background: String, text: String, muted: String?): NessiePalette {
            val dark = palette[background]?.let(NessieColor::isDarkSurface) ?: system.content.isDark
            val base = if (dark) NessieThemes.dark.content else NessieThemes.light.content
            return base.applying(buildMap {
                palette[background]?.let { put(NessieColorRole.Surface, it) }
                palette[text]?.let { put(NessieColorRole.Ink, it) }
                muted?.let(palette::get)?.let { put(NessieColorRole.InkMuted, it) }
                palette["accent"]?.let { put(NessieColorRole.Accent, it) }
                palette["onAccent"]?.let { put(NessieColorRole.OnAccent, it) }
                palette[if (background == "surface") "link" else "accent"]?.let { put(NessieColorRole.Link, it) }
            })
        }
        if (palette.isEmpty()) system else NessieThemeSpec(
            content = scope("surface", "text", "textMuted"),
            navigation = scope("list", "ink", "muted"),
            bar = scope("rail", "railInk", null),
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
            pageOf = copy("Page %1\$lld of %2\$lld").replace("lld", "d"))
    }
    // Material supplies sheet dismissal and accessibility actions from Android resources.
    // Scope their locale to this page without changing the Activity or the WebView.
    val context = LocalContext.current
    val configuration = LocalConfiguration.current
    val localized = remember(copy.locale, context, configuration) {
        if (configuration.locales[0] == copy.locale || copy.launch) context
        else ContextThemeWrapper(context, 0).apply {
            applyOverrideConfiguration(Configuration().apply { setLocale(copy.locale) })
        }
    }
    CompositionLocalProvider(
        LocalPagePalette provides palette,
        LocalContext provides localized,
        LocalResources provides localized.resources,
        LocalConfiguration provides localized.resources.configuration,
    ) { NessieTheme(theme, strings, content) }
}
