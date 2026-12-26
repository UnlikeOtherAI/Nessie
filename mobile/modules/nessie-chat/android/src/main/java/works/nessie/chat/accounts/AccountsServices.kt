package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*
import java.net.URI
import java.util.UUID

internal fun JSONObject.accountStrings(key: String): List<String> =
    optJSONArray(key)?.let { array -> (0 until array.length()).mapNotNull { array.opt(it) as? String } }.orEmpty()

/** The jobs this channel's agent may do for a customer: one row per service and one sheet to add or change one. */
@Composable
internal fun ClientsAccountServices(session: PageSession, endpoint: JSONObject, actions: PageActions) {
    fun label(key: String) = clientsAccountsCopy(session, key)
    val root = "$clientsAccountsApi/${segment(endpoint.id)}"
    val path = "$root/services"
    val read = readPage(path, actions.version) { session.get(path).rows("services") }
    val grants = readPage("$root/service-grants", actions.version) { session.get("$root/grants").rows("grants") }
    val agents = readPage("$root/service-agents", actions.version) { session.get("$root/agents").rows("agents") }
    val canAuto = grants.value.orEmpty().any {
        it.text("userId") == session.route.user && it.text("role") == "manager"
    }
    var selected by remember(path) { mutableStateOf<Pair<String, JSONObject>?>(null) }
    NessieSection(title = label("services.title")) {
        PageNote(label("services.intro"))
        if (endpoint.text("provider") == "web") PageNote(label("services.webNote"))
        if (agents.value?.isEmpty() == true) AccountsWarning(label("services.noAgent"))
        if (read.failed) NessieErrorState(label("services.error"), onRetry = actions::refresh)
        val services = read.value ?: return@NessieSection
        if (services.isEmpty()) PageNote(label("services.empty"))
        for (service in services) key(service.id) {
            AccountsServiceRow(session, endpoint, "$path/${segment(service.id)}", service, actions) {
                selected = service.id to service
            }
        }
        PageButton(label("services.add"), services.size < 20 && grants.value != null) {
            selected = UUID.randomUUID().toString() to JSONObject()
        }
    }
    selected?.let { (id, service) -> key(id) {
        ClientsAccountServiceEditor(session, "$path/${segment(id)}", endpoint, service, canAuto, actions) {
            selected = null
        }
    } }
}

/** What a service does and with what, today's use and the last failure, and whatever a person still has to do. */
@Composable
private fun AccountsServiceRow(
    session: PageSession, endpoint: JSONObject, path: String, service: JSONObject, actions: PageActions,
    edit: () -> Unit,
) {
    fun label(key: String, vararg args: Pair<String, Any?>) = clientsAccountsCopy(session, key, *args)
    fun write(suffix: String, body: JSONObject) {
        actions.submitRecovering("service", { accountsServiceRefusal(session, it) }) {
            session.exchange("$path$suffix", "PUT", body)
            actions.refresh()
        }
    }
    val name = service.text("name")
    val on = service.isNull("pausedAt")
    ClientMarketingLink(name, listOfNotNull(
        if (on) null else label("services.paused"),
        label("services.effect.${service.text("effect")}"),
        label("services.approval.${service.text("approval")}"),
        label("services.identity.${service.text("identity")}"),
    ).joinToString(" · "), open = edit)
    PageNote(accountsServiceSummary(session, service.obj("capability")))
    val today = service.optInt("todayCount")
    val failure = service.optJSONObject("lastFailure")
    val activity = listOfNotNull(
        if (today > 0) accountsCount(session, "services.today", today) else null,
        failure?.let {
            label("services.lastFailure.${it.text("status")}", "time" to accountsAgo(session, it.text("at")))
        },
    ).joinToString(" · ")
    if (activity.isNotEmpty()) PageNote(activity)
    if (!service.isNull("healthReason")) AccountsWarning(label("services.unhealthy"))
    for (origin in service.accountStrings("originsWithoutTeamSignIn")) {
        AccountsWarning(label("services.noSignIn", "origin" to accountsHost(origin)))
        PageButton(label("services.signIn"), actions.busy == null) {
            actions.submit("sign-in", label("services.signInError")) {
                // The team browser is signed in from the person's own conversation with Nessie.
                val room = session.post("/api/v1/messaging/dm/${segment(session.route.user)}", JSONObject())
                session.open("/channels/${segment(room.id)}/tools/browser?session=team")
            }
        }
    }
    if (!service.optBoolean("authorized")) {
        AccountsWarning(label("services.unauthorized"))
        AccountsServiceDraft.of(service).check(endpoint.text("provider")).payload?.let { payload ->
            PageButton(label("services.reauthorize"), actions.busy == null) { write("", payload) }
        }
    }
    ClientsSwitchRow(label("services.switchLabel", "name" to name), on, {
        write("/pause", clientMarketingBody("paused" to !it))
    }, actions.error, accepting = actions.busy == null)
}

private fun accountsHost(origin: String) =
    runCatching { URI(origin).authority }.getOrNull() ?: origin

private fun accountsServiceSummary(session: PageSession, capability: JSONObject) = when (capability.text("kind")) {
    "connector" ->
        accountsCount(session, "services.capability.connector", capability.accountStrings("toolNames").size)
    "calendar" -> clientsAccountsCopy(session, "services.capability.calendar",
        "calendar" to capability.text("calendarId"),
        "operations" to capability.accountStrings("operations").joinToString(", ") {
            clientsAccountsCopy(session, "services.operations.$it")
        })
    else -> clientsAccountsCopy(session, "services.capability.team_browser",
        "origins" to capability.accountStrings("origins").joinToString(", ", transform = ::accountsHost))
}
