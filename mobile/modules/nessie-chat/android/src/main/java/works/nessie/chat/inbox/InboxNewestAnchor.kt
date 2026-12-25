@file:OptIn(androidx.compose.foundation.ExperimentalFoundationApi::class)

package works.nessie.chat

import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.relocation.BringIntoViewRequester
import androidx.compose.foundation.relocation.bringIntoViewRequester
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.layout.boundsInWindow
import androidx.compose.ui.layout.onGloballyPositioned
import works.nessie.ui.NessieSpace

/**
 * Stands after the messages of a conversation. The conversation opens at its newest one and follows the
 * next while the person is still there; somebody reading further up is left where they are, as on the web.
 */
@Composable
internal fun InboxNewestAnchor(conversation: String, newest: String?) {
    val anchor = remember(conversation) { BringIntoViewRequester() }
    val place = remember(conversation) { NewestPlace() }
    // Read while composing: laying out the new message moves the anchor away before the effect runs.
    val follows = remember(conversation, newest) { place.inView }
    LaunchedEffect(conversation, newest) {
        if (!follows || newest == null) return@LaunchedEffect
        withFrameNanos { }
        anchor.bringIntoView()
    }
    Spacer(Modifier.fillMaxWidth().height(NessieSpace.s4).bringIntoViewRequester(anchor)
        .onGloballyPositioned { place.inView = newest == null || it.boundsInWindow().height > 0f })
}

private class NewestPlace { var inView = true }
