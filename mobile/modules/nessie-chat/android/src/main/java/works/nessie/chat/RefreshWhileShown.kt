package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.delay

/** Reads a list again while it is on screen, and at once on coming back to it. */
@Composable
internal fun RefreshWhileShown(refresh: () -> Unit) {
    val presented = LocalPagePresented.current
    var seen by remember { mutableStateOf(false) }
    LaunchedEffect(presented) {
        if (!presented) return@LaunchedEffect
        if (seen) refresh()
        seen = true
        while (true) {
            delay(30_000)
            refresh()
        }
    }
}
