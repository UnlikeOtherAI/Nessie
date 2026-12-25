package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

@Composable
internal fun ClientsAccountAccess(session: PageSession, endpoint: JSONObject, actions: PageActions) {
    fun label(key: String) = clientsAccountsCopy(session, key)
    val path = "$clientsAccountsApi/${segment(endpoint.id)}"
    val read = readPage("$path/grants", actions.version) { session.get("$path/grants") }
    val grants = read.value ?: run {
        if (read.failed) NessieErrorState(label("accounts.error"), onRetry = actions::refresh)
        return
    }
    fun update(suffix: String, method: String, body: JSONObject? = null) {
        actions.submit(suffix, label("accounts.changeError")) {
            session.exchange("$path/$suffix", method, body)
            actions.refresh()
        }
    }
    val existing = grants.rows("grants")
    val roles = listOf("responder", "manager").map { it to label("accounts.roles.$it") }
    val manage = grants.optBoolean("canManage")
    val presence = readPage("$path/presence", actions.version) {
        clientsAccountOptional { session.get("/api/v1/identity/presence").rows("users") }.orEmpty()
            .associateBy { it.text("userId") }
    }
    NessieSection(title = label("accounts.access")) {
        PageNote(label("accounts.accessHelp"))
        for (grant in existing) {
            val user = segment(grant.text("userId"))
            if (user.isEmpty()) continue
            val role = grant.text("role")
            AccountsPresence(session, grant, presence.value.orEmpty()[grant.text("userId")])
            if (manage) {
                ClientMarketingChoice(grant.clientMarketingLabel(), role, roles) {
                    update("grants/$user", "PUT", clientMarketingBody("role" to it))
                }
                PageButton(label("accounts.remove") + " · " + grant.clientMarketingLabel(), actions.busy == null) {
                    update("grants/$user", "DELETE", clientMarketingBody("remove" to true))
                }
            } else NessieValueRow(grant.clientMarketingLabel(), label("accounts.roles.$role"))
        }
        if (manage) {
            val candidates = readPage("$path/grant-candidates", actions.version) {
                session.get("$path/grant-candidates").rows("users")
            }
            if (candidates.failed) NessieErrorState(label("accounts.error"), onRetry = actions::refresh)
            var person by remember(path) { mutableStateOf("") }
            var role by remember(path) { mutableStateOf("responder") }
            val unused = candidates.value.orEmpty().filter { candidate -> existing.none { it.text("userId") ==
                candidate.id } }
            ClientMarketingChoice(label("accounts.addPerson"), person, unused.clientMarketingOptions()) { person = it }
            ClientMarketingChoice(label("accounts.grantRole"), role, roles) { role = it }
            PageButton(label("accounts.addAccess"), segment(person).isNotEmpty() &&
                unused.any { it.id == person } && actions.busy == null) {
                update("grants/${segment(person)}", "PUT", clientMarketingBody("role" to role))
                person = ""
            }
            if (endpoint.text("provider") == "email") {
                ClientMarketingChoice(label("accounts.monitor"), grants.text("monitorUserId"),
                    existing.map { it.text("userId") to it.clientMarketingLabel() }) {
                    update("monitor", "PATCH", clientMarketingBody("monitorUserId" to it))
                }
                PageNote(label("accounts.monitorHelp"))
            }
        }
    }
}

/** The server's entry, offline when there is none; the viewer is online unless they chose Away. */
@Composable
private fun AccountsPresence(session: PageSession, grant: JSONObject, entry: JSONObject?) {
    val state = if (grant.text("userId") == session.route.user) {
        if (entry?.text("manualState") == "away") "away" else "online"
    } else entry?.text("state").orEmpty().ifEmpty { "offline" }
    val mark = when (state) {
        "online" -> NessiePresence.Online
        "away" -> NessiePresence.Away
        else -> NessiePresence.Offline
    }
    NessieListRow(grant.clientMarketingLabel(), leading = NessieRowLeading.Avatar(grant.clientMarketingLabel(),
        presence = mark), subtitle = clientsAccountsCopy(session, "presence.$state"))
}
