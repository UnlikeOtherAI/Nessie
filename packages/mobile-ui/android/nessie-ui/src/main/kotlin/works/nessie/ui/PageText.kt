package works.nessie.ui

import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.Density

/**
 * Keeps a page's own text size in what opens over it. A sheet, a menu and a question each stand in a
 * window of their own, which would otherwise go back to the device's size; `page` is read before it opens.
 */
@Composable
internal fun PageText(page: Density, content: @Composable () -> Unit) {
    CompositionLocalProvider(LocalDensity provides page, content = content)
}
