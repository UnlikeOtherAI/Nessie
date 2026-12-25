package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import works.nessie.ui.*

/** An unwritten `[[wikilink]]` offers to create its page in this space, as the web reader does. */
@Composable
internal fun DocsWikilinkCreate(session: PageSession, spaceId: String, title: String?, close: () -> Unit) {
    val scope = rememberCoroutineScope()
    var failure by remember { mutableStateOf<String?>(null) }
    failure?.let { NessiePageMargin { NessieNotice(it, tone = NessieTone.Warning) } }
    NessieConfirm(
        isPresented = title != null,
        title = session.docs("wikilink.createDocument", "title" to title.orEmpty()),
        confirmTitle = session.docs("wikilink.create"),
        cancelTitle = session.docs("wikilink.cancel"),
        destructive = false,
        onDismiss = close,
        onConfirm = {
            val name = title ?: return@NessieConfirm
            scope.launch {
                try {
                    failure = null
                    val created = DocsApi.createPage(session, spaceId, null, "document", name)
                    session.open(DocsLinks.address(created.id))
                } catch (error: CancellationException) {
                    throw error
                } catch (error: Exception) {
                    failure = error.refusal(session.docs("error.actionFailed"))
                }
            }
        },
    )
}
