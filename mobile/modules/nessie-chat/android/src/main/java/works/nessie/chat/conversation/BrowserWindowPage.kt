package works.nessie.chat

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import works.nessie.ui.*

/**
 * `/browser-window/:sessionId`: one live cloud browser on its own, as the web pops it out of the conversation.
 * The address names only the browser, so what needs its conversation (an agent's window size) stays there.
 */
@Composable
internal fun BrowserWindowPage(session: PageSession, browser: String) {
    NessieScreen(topBar = {
        PageTopBar(session.copy("Browser"), leading = NessieBarLeading.Back { session.emit("back") })
    }) {
        Column(Modifier.fillMaxWidth().padding(NessieSpace.s16)) {
            BrowserViewer(
                session, browser, thread = "", claim = false, takeRequested = false, handBackTo = "",
            ) { session.emit("back") }
        }
    }
}
