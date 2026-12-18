package works.nessie.chat

import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.luminance
import works.nessie.ui.*

/** Keep the three scopes independent. A team can choose light pages and a dark navigation bar. */
@Composable
internal fun PagesTheme(copy: PageCopy, palette: Map<String, String>, content: @Composable () -> Unit) {
    val system = nessieSystemTheme()
    val theme = remember(palette, system) {
        fun color(key: String) = palette[key]?.let { value ->
            runCatching { Color(android.graphics.Color.parseColor(value)) }.getOrNull()
        }
        fun scope(background: String, text: String, muted: String?): NessiePalette {
            val surface = color(background) ?: return system.content
            val base = if (surface.luminance() < 0.18f) NessieThemes.dark.content else NessieThemes.light.content
            return base.copy(surface = surface, ink = color(text) ?: base.ink,
                inkMuted = muted?.let(::color) ?: base.inkMuted,
                accent = color("accent") ?: base.accent, onAccent = color("onAccent") ?: base.onAccent,
                link = if (background == "surface") color("link") ?: base.link else base.link)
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
            loadMore = copy("Load more"), required = copy("Required"), remove = copy("Remove"))
    }
    NessieTheme(theme, strings, content)
}
