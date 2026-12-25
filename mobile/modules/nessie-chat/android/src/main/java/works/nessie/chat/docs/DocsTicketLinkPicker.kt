package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.delay
import org.json.JSONObject
import works.nessie.ui.*

private class DocsRefusedLink(val page: JSONObject, val destination: JSONObject)

/** Finds a document to link. When this board's people cannot read it, a copy is offered and explained first. */
@Composable
internal fun DocsTicketLinkPicker(session: PageSession, taskId: String, done: (Boolean) -> Unit) {
    val actions = rememberActions()
    var query by remember { mutableStateOf("") }
    var refused by remember { mutableStateOf<DocsRefusedLink?>(null) }
    var copying by remember { mutableStateOf(false) }
    var copyFailed by remember { mutableStateOf(false) }

    actions.error?.let { NessiePageMargin { NessieNotice(it, tone = NessieTone.Warning) } }
    if (copyFailed) {
        NessiePageMargin { NessieNotice(session.docs("ticket.copyError"), tone = NessieTone.Warning) }
    }
    val asked = refused
    if (asked != null) {
        NessiePageMargin { NessieNotice(session.docs("ticket.noBoardAccess"), tone = NessieTone.Warning) }
        NessiePageMargin {
            NessieNotice(session.docs("ticket.copyWarning", "name" to asked.page.text("title")))
        }
        NessiePageMargin {
            NessieButton(
                session.docs(if (copying) "ticket.copying" else "ticket.makeCopy"),
                onClick = {
                    actions.submitRecovering("copy", { moveRefusal(session, it) }) {
                        copyFailed = false
                        val job = DocsTicketApi.copy(session, asked.page.id, asked.destination)
                        if (job != null) {
                            copying = true
                            var state = DocsApi.transferState(session, job)
                            while (state.status != "done" && state.status != "failed") {
                                delay(2_000)
                                state = DocsApi.transferState(session, job)
                            }
                            copying = false
                            if (state.status == "failed") {
                                copyFailed = true
                                return@submitRecovering
                            }
                        }
                        done(true)
                    }
                },
                variant = NessieButtonVariant.Primary, fullWidth = true,
                enabled = actions.busy == null, isLoading = actions.busy == "copy",
            )
        }
    } else {
        NessiePageMargin {
            NessieSearchField(query, { query = it }, placeholder = session.docs("ticket.selectDocument"))
        }
        val link: (JSONObject) -> Unit = { page ->
            actions.submit("link", session.docs("ticket.linkError")) {
                val destination = DocsTicketApi.link(session, taskId, page.id)
                if (destination == null) done(true) else refused = DocsRefusedLink(page, destination)
            }
        }
        if (query.isBlank()) {
            DocsTicketBrowser(session, actions.busy == null, link = link)
        } else {
            DocsSearchResults(session, spaceId = null, query = query.trim(), open = link)
        }
    }
    NessieButton(
        session.docs("ticket.cancelLink"), onClick = { done(false) },
        variant = NessieButtonVariant.Plain, fullWidth = true, enabled = actions.busy == null,
    )
}
