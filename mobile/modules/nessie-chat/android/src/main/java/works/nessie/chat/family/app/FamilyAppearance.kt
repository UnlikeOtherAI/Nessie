package works.nessie.chat

import android.content.Context
import android.graphics.BitmapFactory
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.painter.BitmapPainter
import androidx.compose.ui.graphics.painter.Painter
import androidx.compose.ui.platform.LocalContext
import works.nessie.ui.NessieColorRole
import works.nessie.ui.NessiePalette
import works.nessie.ui.NessieThemeSpec
import works.nessie.ui.NessieThemes
import works.nessie.ui.applying
import java.util.concurrent.ConcurrentHashMap

/**
 * The family's own colours (`:root[data-shell='family']` in `admin/src/styles.css`,
 * docs/standards/family-shell.md): warm paper with white cards by day, and their dark pair. A
 * child's view takes a sunnier paper. Screens never name a colour; they read the theme.
 */
internal object FamilyAppearance {
    fun values(dark: Boolean, child: Boolean, language: String): Map<String, String> {
        val values = if (dark) mutableMapOf(
            "surface" to "#12161f", "card" to "#1b2130", "text" to "#f3efe7", "textMuted" to "#9aa3b5",
            "divider" to "#2a3142", "controlSurface" to "#232a3a", "accent" to "#5b9dff", "onAccent" to "#0b172a",
            "link" to "#5b9dff", "selection" to "#17304f", "success" to "#2fd3aa", "danger" to "#ff6a6a",
        ) else mutableMapOf(
            "surface" to if (child) "#fff0c9" else "#fff7ec", "card" to "#ffffff", "text" to "#0b172a",
            "textMuted" to "#5d6779", "divider" to if (child) "#f3d28a" else "#f0e2cc",
            "controlSurface" to "#f3f5f9", "accent" to "#0266fa", "onAccent" to "#ffffff", "link" to "#0149b8",
            "selection" to "#e3f1ff", "success" to "#06bc90", "danger" to "#c62828",
        )
        // One paper from the status bar to the gesture bar: the bars are the page's own colour.
        values["rail"] = values.getValue("surface")
        values["railInk"] = values.getValue("text")
        values["list"] = values.getValue("surface")
        values["ink"] = values.getValue("text")
        values["muted"] = values.getValue("textMuted")
        values["clearance"] = "0"
        values["language"] = language
        return values
    }

    /** The design system in the family's colours: a paper page, white cards, the family's blue. */
    fun theme(values: Map<String, String>, dark: Boolean): NessieThemeSpec {
        val base = if (dark) NessieThemes.dark.content else NessieThemes.light.content
        fun scope(surface: String): NessiePalette = base.applying(mapOf(
            NessieColorRole.Surface to values.getValue(surface),
            NessieColorRole.SurfaceSunken to values.getValue("surface"),
            NessieColorRole.SurfaceRaised to values.getValue("controlSurface"),
            NessieColorRole.Ink to values.getValue("text"),
            NessieColorRole.InkMuted to values.getValue("textMuted"),
            NessieColorRole.InkSubtle to values.getValue("textMuted"),
            NessieColorRole.Divider to values.getValue("divider"),
            NessieColorRole.Border to values.getValue("divider"),
            NessieColorRole.Accent to values.getValue("accent"),
            NessieColorRole.OnAccent to values.getValue("onAccent"),
            NessieColorRole.AccentSoft to values.getValue("selection"),
            NessieColorRole.Link to values.getValue("link"),
            NessieColorRole.Success to values.getValue("success"),
        )).copy(isDark = dark)
        // The bars sit on the paper itself.
        return NessieThemeSpec(content = scope("card"), navigation = scope("surface"), bar = scope("surface"))
    }
}

/**
 * The family's pictures, shipped in the app: helper portraits, the picture choices on Me and
 * Nessie's mark (`family-art.gradle`).
 */
internal object FamilyArt {
    /** The helpers a family can have, by the key their listing carries (`recruitKey`). */
    val helpers = listOf("nessie", "digit", "lingo", "atom", "sage", "coach", "basil", "tick", "clip", "atlas")
    val avatars = (1..12).map { "avatar-%02d".format(it) }

    private val cache = ConcurrentHashMap<String, Painter>()

    fun painter(context: Context, name: String): Painter? = cache[name] ?: runCatching {
        context.assets.open("family-art/$name.webp").use(BitmapFactory::decodeStream)
    }.getOrNull()?.let { BitmapPainter(it.asImageBitmap()).also { painter -> cache[name] = painter } }

    /** The file a picture choice is sent from (`PUT …/avatar` takes the bytes). */
    fun bytes(context: Context, name: String): ByteArray? = runCatching {
        context.assets.open("family-art/$name.webp").use { it.readBytes() }
    }.getOrNull()
}

/** A helper's portrait; null for a helper the family made up, which shows its initials. */
@Composable
internal fun familyHelperPortrait(key: String?): Painter? {
    val context = LocalContext.current.applicationContext
    return remember(key) { key?.takeIf { it in FamilyArt.helpers }?.let { FamilyArt.painter(context, "helper-$it") } }
}

@Composable
internal fun familyArt(name: String): Painter? {
    val context = LocalContext.current.applicationContext
    return remember(name) { FamilyArt.painter(context, name) }
}
