package works.nessie.chat

import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect

/** What stands on the screen that nobody may photograph: a shown password, a key, or one being typed. */
internal object SecretScreens {
    // Composition and the shake both run on the main thread.
    private var marks = 0
    val showing get() = marks > 0

    fun enter() { marks += 1 }
    fun leave() { marks -= 1 }
}

/**
 * While this is composed on the page in front, shaking the device takes no picture (ShakeReport.kt). Beside a
 * field for a secret, [shown] says whether anything has been typed into it.
 */
@Composable
internal fun SecretOnScreen(shown: Boolean = true) {
    val counts = shown && LocalPagePresented.current
    DisposableEffect(counts) {
        if (counts) SecretScreens.enter()
        onDispose { if (counts) SecretScreens.leave() }
    }
}
