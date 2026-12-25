package works.nessie.chat

import androidx.compose.runtime.Composable
import works.nessie.ui.*

/** The window sizes a cloud browser may be given, the same five everywhere. */
internal data class BrowserWindowSize(val id: String, val name: String, val width: Int, val height: Int)

private val browserWindowSizes = listOf(
    BrowserWindowSize("laptop", "Laptop", 1280, 800),
    BrowserWindowSize("desktop", "Desktop", 1440, 900),
    BrowserWindowSize("wide", "Wide", 1680, 1050),
    BrowserWindowSize("tablet", "Tablet", 768, 1024),
    BrowserWindowSize("phone", "Phone", 390, 844),
)

/** Picks the browser's window size. A size that is none of the five is shown as it is. */
@Composable
internal fun BrowserWindowPicker(
    session: PageSession, width: Int, height: Int, enabled: Boolean, choose: (BrowserWindowSize) -> Unit,
) {
    val copy = session.copy
    val matched = browserWindowSizes.firstOrNull { it.width == width && it.height == height }
    val presets = browserWindowSizes.map { NessieOption(it.id, "${copy(it.name)} · ${it.width}×${it.height}") }
    val custom = matched == null && width > 0 && height > 0
    val options = if (custom) listOf(NessieOption("", "$width×$height")) + presets else presets
    NessieFormField(copy("Window size")) {
        NessieSelect(
            copy("Window size"), matched?.id ?: if (custom) "" else null,
            { id -> browserWindowSizes.firstOrNull { it.id == id }?.let(choose) }, options, enabled = enabled,
        )
    }
}
