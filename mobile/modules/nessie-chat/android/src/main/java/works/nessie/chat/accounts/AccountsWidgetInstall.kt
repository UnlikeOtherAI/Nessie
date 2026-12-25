package works.nessie.chat

import android.net.Uri
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import org.json.JSONObject
import works.nessie.ui.*

/** Step 5: visibility, the embed code, the brief for an AI assistant, where it was last seen, and the key. */
@Composable
internal fun AccountsWidgetInstall(context: AccountsWidgetContext, actions: PageActions) {
    fun label(key: String) = context.label(key)
    val widget = context.widget
    val hidden = widget.obj("limits").optBoolean("hiddenOnWebsites")
    val script = widget.text("scriptUrl")
    val snippet = "<script src=\"$script\" data-key=\"${widget.text("key")}\" async></script>"
    val origin = Uri.parse(script).let { if (it.scheme == null) script else "${it.scheme}://${it.encodedAuthority}" }
    var csp by remember { mutableStateOf(false) }
    var advanced by remember { mutableStateOf(false) }
    var confirmation by remember { mutableStateOf("") }
    val android = LocalContext.current
    NessieSection(title = label("web.install.title")) {
        ClientsSwitchRow(label("web.install.shown"), !hidden, { context.limits("hiddenOnWebsites", !it) },
            context.refused, detail = label(if (hidden) "web.install.shownOffHelp" else "web.install.shownHelp"))
        AccountsWidgetSeen(context)
        PageNote(label("web.install.snippetLabel"))
        PageNote(snippet)
        AccountsCopy(label("web.install.copyCode"), context.session.copy("Copied"), snippet)
        PageButton(context.session.copy("Share")) { if (context.session.active()) android.sharePageText(snippet) }
        PageNote(label("web.install.snippetHelp"))
        PageNote(label("web.install.ai"))
        val domains = widget.obj("limits").accountStrings("allowedDomains")
        AccountsCopy(label("web.install.copyPrompt"), label("web.install.promptCopied"), context.label(
            "web.install.prompt",
            "corner" to label("web.look.corners." + widget.obj("appearance").text("position")),
            "domains" to domains.joinToString(", ").ifEmpty { label("web.install.promptNoDomains") },
            "origin" to origin, "snippet" to snippet))
        NessieDisclosure(label("web.install.csp"), csp, { csp = it }) {
            PageNote(context.label("web.install.cspHelp", "origin" to origin))
        }
        NessieDisclosure(label("web.install.advanced"), advanced, { advanced = it }) {
            PageNote(label("web.install.key") + ": " + widget.text("key"))
            AccountsCopy(label("web.install.key"), context.session.copy("Copied"), widget.text("key"))
            PageNote(label("web.install.keyHelp"))
            PageButton(label("web.install.rotate"), actions.busy == null) { confirmation = "rotate" }
        }
        if (context.endpoint.optBoolean("canManage")) PageButton(label("web.remove.action"), actions.busy == null) {
            confirmation = "remove"
        }
    }
    if (confirmation.isNotEmpty()) AccountsWidgetConfirm(context, actions, confirmation) { confirmation = "" }
}

@Composable
private fun AccountsWidgetSeen(context: AccountsWidgetContext) {
    val seen = context.widget.obj("seen")
    val origin = seen.text("lastOrigin")
    PageNote(if (seen.isNull("lastSeenAt") || origin.isEmpty()) context.label("web.install.seen.never")
    else context.label("web.install.seen.live", "domain" to (accountsWidgetHost(origin) ?: origin),
        "when" to accountsAgo(context.session, seen.text("lastSeenAt"))))
}

@Composable
private fun AccountsWidgetConfirm(
    context: AccountsWidgetContext, actions: PageActions, kind: String, dismiss: () -> Unit,
) {
    val rotating = kind == "rotate"
    val name = "label" to context.widget.text("label")
    val title = context.label(if (rotating) "web.install.rotateTitle" else "web.remove.title", name)
    val message = context.label(if (rotating) "web.install.rotateBody" else "web.remove.body", name)
    NessieConfirm(isPresented = true, title = title, message = message,
        confirmTitle = context.label(if (rotating) "web.install.rotateConfirm" else "web.remove.confirm"),
        cancelTitle = context.label("common.cancel"), onDismiss = dismiss, onConfirm = {
            val failure = context.label(if (rotating) "web.install.rotateError" else "web.remove.error")
            actions.submit(kind, failure) {
                if (rotating) {
                    context.session.post("${context.path}/key", JSONObject())
                    actions.refresh()
                } else {
                    context.session.exchange(context.path, "DELETE", clientMarketingBody("remove" to true))
                    context.session.open(clientsAccountsHome)
                }
            }
        })
}
