package works.nessie.chat

import android.content.Context
import android.graphics.BitmapFactory
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.painter.BitmapPainter
import androidx.compose.ui.graphics.painter.Painter
import androidx.compose.ui.platform.LocalContext
import org.json.JSONObject
import works.nessie.family.ui.FamPalette
import works.nessie.family.ui.FamPersonColour
import works.nessie.family.ui.FamView
import works.nessie.family.ui.theme
import works.nessie.ui.NessieColor
import works.nessie.ui.NessieThemeSpec
import java.util.concurrent.ConcurrentHashMap

/** From this width the page keeps a wider margin. */
private const val WIDE_MARGIN_FROM = 700

/**
 * The family's own design (`packages/family-ui`), as the app core asks for it: by day or by night,
 * for who is looking (`view`), and with everybody in their own colour (`people`). Screens never
 * name a colour; they read the design system.
 */
internal class FamilyLook private constructor(
    val palette: FamPalette, val view: FamView, people: Map<String, FamPersonColour>, isWide: Boolean,
) {
    val theme: NessieThemeSpec = palette.theme(people.mapValues { it.value.ink(palette) }, isWide)

    companion object {
        /** Null everywhere but in the family app, which alone names who is looking. */
        fun of(values: Map<String, String>, width: Int): FamilyLook? {
            val view = values["view"] ?: return null
            val isDark = values["surface"]?.let(NessieColor::isDarkSurface) == true
            val people = runCatching { JSONObject(values["people"].orEmpty()) }.getOrNull() ?: JSONObject()
            return FamilyLook(
                if (isDark) FamPalette.night else FamPalette.day,
                when (view) { "child" -> FamView.Child; "young" -> FamView.Young; else -> FamView.GrownUp },
                people.keys().asSequence().associateWith {
                    FamPersonColour.named(people.text(it)) ?: FamPersonColour.Family
                },
                isWide = width >= WIDE_MARGIN_FROM,
            )
        }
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
