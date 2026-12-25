package works.nessie.chat

import android.content.Context
import android.graphics.BitmapFactory
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.painter.BitmapPainter
import androidx.compose.ui.graphics.painter.Painter
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.platform.LocalContext
import works.nessie.family.ui.FamPalette
import works.nessie.family.ui.FamView
import java.util.Locale
import java.util.concurrent.ConcurrentHashMap

/**
 * The family's own design (`packages/family-ui`): its colours by day and by night, and its shape.
 * Screens never name a colour; they read the design system.
 */
internal object FamilyAppearance {
    private fun css(colour: Color): String = String.format(Locale.ROOT, "#%06x", colour.toArgb() and 0xFFFFFF)

    fun palette(dark: Boolean): FamPalette = if (dark) FamPalette.night else FamPalette.day

    /** The same colours by the names the app's conversation reads. */
    fun values(palette: FamPalette, language: String): Map<String, String> {
        val page = css(palette.page)
        val ink = css(palette.ink)
        val muted = css(palette.inkMuted)
        return mapOf(
            "surface" to page, "rail" to page, "list" to page, "card" to page, "text" to ink, "ink" to ink,
            "railInk" to ink, "textMuted" to muted, "muted" to muted, "divider" to css(palette.line),
            "controlSurface" to css(palette.surface), "accent" to css(palette.action),
            "onAccent" to css(palette.onAction), "link" to css(palette.link), "selection" to css(palette.actionSoft),
            "success" to css(palette.good), "warning" to css(palette.alert), "danger" to css(palette.danger),
            "clearance" to "0", "language" to language,
        )
    }
}

/** Who is looking, as the design system draws for them. */
internal val FamilyPresentation.view: FamView
    get() = when (this) {
        FamilyPresentation.GrownUp -> FamView.GrownUp
        FamilyPresentation.Child -> FamView.Child
        FamilyPresentation.Young -> FamView.Young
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
