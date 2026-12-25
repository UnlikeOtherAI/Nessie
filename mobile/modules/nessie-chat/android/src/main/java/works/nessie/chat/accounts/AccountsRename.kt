package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

/** Where a channel's mailbox sign-in is edited: the person's own settings for a personal channel. */
internal fun accountsMailboxSettingsRoute(endpoint: JSONObject): String {
    val root = if (endpoint.text("audience") == "personal") "/settings/accounts" else "/admin/connections"
    return "$root/mailbox:${segment(endpoint.text("mailboxConnectionId"))}"
}

/** **Edit** on every email channel: the mailbox it connects, or, on a shared Google account, its name. */
@Composable
internal fun AccountsChannelEdit(session: PageSession, endpoint: JSONObject, actions: PageActions) {
    fun label(key: String, vararg args: Pair<String, Any?>) = clientsAccountsCopy(session, key, *args)
    val mailbox = endpoint.text("mailboxConnectionId").isNotEmpty()
    var renaming by remember(endpoint.id) { mutableStateOf(false) }
    if (mailbox && endpoint.optBoolean("canEditMailbox")) {
        PageButton(label("mailbox.edit")) { session.open(accountsMailboxSettingsRoute(endpoint)) }
        return
    }
    if (endpoint.text("provider") != "email" || mailbox || !endpoint.optBoolean("canManage") ||
        endpoint.text("status") == "disconnected") return
    if (!renaming) {
        PageButton(label("mailbox.edit")) { renaming = true }
        return
    }
    var name by remember { mutableStateOf(endpoint.text("label")) }
    var problem by remember { mutableStateOf<String?>(null) }
    NessieSection(title = label("accounts.rename.title")) {
        PageNote(label("accounts.rename.help", "address" to endpoint.text("address")))
        AccountsField(label("accounts.rename.name"), name, { name = it.take(120); problem = null }, error = problem)
        PageButton(label("common.save"), actions.busy == null) {
            val value = name.trim()
            when (value) {
                "" -> problem = label("common.required")
                endpoint.text("label") -> renaming = false
                else -> actions.submitRecovering("rename", { _ ->
                    label("accounts.rename.failed").also { problem = it }
                }) {
                    session.post("$clientsAccountsApi/${segment(endpoint.id)}/label",
                        clientMarketingBody("label" to value))
                    renaming = false
                    actions.refresh()
                }
            }
        }
        PageButton(label("common.cancel"), actions.busy == null) { renaming = false }
    }
}
