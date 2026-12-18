package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.*
import java.util.UUID

internal fun JSONObject.accountStrings(key: String): List<String> =
    optJSONArray(key)?.let { array -> (0 until array.length()).mapNotNull { array.opt(it) as? String } }.orEmpty()

@Composable
internal fun ClientsAccountServices(session: PageSession, endpoint: JSONObject, actions: PageActions) {
    fun label(key: String) = clientsAccountsCopy(session, key)
    val root = "$clientsAccountsApi/${segment(endpoint.id)}"
    val path = "$root/services"
    val read = readPage(path, actions.version) { session.get(path).rows("services") }
    var selected by remember(path) { mutableStateOf<Pair<String, JSONObject>?>(null) }
    NessieSection(title = label("services.title")) {
        if (read.failed) NessieErrorState(label("accounts.error"), onRetry = actions::refresh)
        val services = read.value ?: return@NessieSection
        if (services.isEmpty()) PageNote(label("services.empty"))
        for (service in services) {
            ClientMarketingLink(service.clientMarketingLabel()) { selected = service.id to service }
            NessieSwitchRow(clientsAccountsCopy(session, "services.switchLabel", "name" to service.clientMarketingLabel()),
                service.isNull("pausedAt"), {
                    actions.submit("pause", label("accounts.error")) {
                        session.exchange("$path/${segment(service.id)}/pause", "PUT", clientMarketingBody("paused" to !it))
                        actions.refresh()
                    }
                })
            if (!service.optBoolean("authorized")) PageNote(label("services.unauthorized"))
        }
        PageButton(label("services.add"), actions.busy == null) {
            selected = UUID.randomUUID().toString() to JSONObject()
        }
    }
    selected?.let { (id, service) -> key(id) {
        ClientsAccountServiceEditor(session, root, "$path/${segment(id)}", endpoint, service, actions) { selected = null }
    } }
}

@Composable
private fun ClientsAccountServiceEditor(
    session: PageSession,
    root: String,
    path: String,
    endpoint: JSONObject,
    service: JSONObject,
    actions: PageActions,
    close: () -> Unit,
) {
    fun label(key: String) = clientsAccountsCopy(session, key)
    fun dialog(key: String) = label("services.dialog.$key")
    val web = endpoint.text("provider") == "web"
    val fresh = service.id.isEmpty()
    var name by remember { mutableStateOf(service.text("name")) }
    var procedure by remember { mutableStateOf(service.text("procedure")) }
    var fields by remember { mutableStateOf(service.rows("fields")) }
    var effect by remember { mutableStateOf(service.text("effect").ifEmpty { "read" }) }
    var identity by remember { mutableStateOf(service.text("identity").ifEmpty { if (web) "none" else "sender" }) }
    var daily by remember { mutableStateOf(service.obj("limits").optInt("perCustomerPerDay", 5).toString()) }
    var hourly by remember { mutableStateOf(service.obj("limits").optInt("perEndpointPerHour", 20).toString()) }
    var ask by remember { mutableStateOf(service.text("approval") != "automatic") }
    var removing by remember { mutableStateOf(false) }
    val capability = service.obj("capability")
    var kind by remember { mutableStateOf(capability.text("kind").ifEmpty { "team_browser" }) }
    var origins by remember { mutableStateOf(capability.accountStrings("origins").joinToString("\n")) }
    var calendarAccount by remember { mutableStateOf(capability.text("accountId")) }
    var calendar by remember { mutableStateOf(capability.text("calendarId").ifEmpty { "primary" }) }
    var operations by remember { mutableStateOf(capability.accountStrings("operations").ifEmpty { listOf("freebusy") }) }
    var app by remember { mutableStateOf(service.obj("connectorContext").text("appKey")) }
    var instance by remember { mutableStateOf(capability.text("instanceId")) }
    var tools by remember { mutableStateOf(capability.accountStrings("toolNames")) }
    val grants = readPage("$root/service-grants", actions.version) { session.get("$root/grants").rows("grants") }
    val mayAuto = grants.value.orEmpty().any { it.text("userId") == session.route.user && it.text("role") == "manager" }
    NessiePageHeader(dialog(if (fresh) "addTitle" else "editTitle"))
    ClientMarketingField(dialog("name"), name, { name = it })
    ClientMarketingField(dialog("procedure"), procedure, { procedure = it }, true)
    ClientMarketingChoice(dialog("capability"), kind, listOf("team_browser", "calendar", "connector").map {
        it to dialog("kinds.$it")
    }) { kind = it }
    when (kind) {
        "team_browser" -> ClientMarketingField(dialog("origins"), origins, { origins = it }, true)
        "calendar" -> {
            val accounts = readPage("service-calendars", actions.version) {
                session.get("$clientMarketingApi/connections").rows("connections").filter {
                    it.text("provider") == "google"
                }
            }
            if (accounts.failed) NessieErrorState(label("accounts.error"), onRetry = actions::refresh)
            ClientMarketingChoice(dialog("calendarAccount"), calendarAccount, accounts.value.orEmpty().map {
                it.id to it.text("externalUserId")
            }) { calendarAccount = it }
            ClientMarketingField(dialog("calendarId"), calendar, { calendar = it })
            for (op in listOf("freebusy", "create")) NessieSwitchRow(dialog("operationChoices.$op"), op in operations, {
                operations = if (it) operations + op else operations - op
            })
        }
        "connector" -> {
            val apps = readPage("service-apps", actions.version) {
                session.get("/api/v1/integrations/apps?installed=true").rows("apps")
            }
            if (apps.failed) NessieErrorState(label("accounts.error"), onRetry = actions::refresh)
            ClientMarketingChoice(dialog("app"), app, apps.value.orEmpty().map {
                it.text("slug").ifEmpty { it.id } to it.clientMarketingLabel()
            }) { app = it; instance = ""; tools = emptyList() }
            if (segment(app).isNotEmpty()) {
                val detail = readPage("service-app" to app, actions.version) {
                    session.get("/api/v1/integrations/apps/${segment(app)}")
                }
                if (detail.failed) NessieErrorState(label("accounts.error"), onRetry = actions::refresh)
                detail.value?.let { value ->
                    ClientMarketingChoice(dialog("connection"), instance, value.rows("connections").clientMarketingOptions()) {
                        instance = it; tools = emptyList()
                    }
                    for (tool in value.obj("capabilities").rows("tools")) {
                        val toolName = tool.text("name")
                        NessieSwitchRow(toolName, toolName in tools, {
                            tools = if (it) tools + toolName else tools - toolName
                        })
                    }
                }
            }
        }
    }
    NessieSection(title = dialog("fields")) {
        for ((index, field) in fields.withIndex()) {
            fun change(key: String, value: Any) {
                fields = fields.toMutableList().apply { set(index, JSONObject(field.toString()).put(key, value)) }
            }
            val fieldType = field.text("type")
            ClientMarketingField(dialog("fieldName"), field.text("name"), { change("name", it) })
            ClientMarketingChoice(dialog("fieldType"), fieldType, listOf("text", "integer", "enum", "date", "time").map {
                it to dialog("fieldTypes.$it")
            }) { change("type", it) }
            NessieSwitchRow(dialog("fieldRequired"), field.optBoolean("required"), { change("required", it) })
            if (fieldType == "text") ClientMarketingField(dialog("fieldMaxLength"), field.optString("maxLength", "200"), {
                change("maxLength", it.filter(Char::isDigit))
            })
            if (fieldType == "enum") ClientMarketingField(clientsAccountsCopy(session, "services.dialog.fieldOptions",
                "name" to field.text("name")), field.accountStrings("options").joinToString("\n"), {
                    change("options", JSONArray(it.lines()))
                }, true)
            PageButton(clientsAccountsCopy(session, "services.dialog.removeField", "name" to field.text("name"))) {
                fields = fields.toMutableList().apply { removeAt(index) }
            }
        }
        PageButton(dialog("addField"), fields.size < 20) {
            fields = fields + clientMarketingBody("name" to "", "type" to "text", "required" to true, "maxLength" to 200)
        }
    }
    ClientMarketingField(dialog("perCustomerPerDay"), daily, { daily = it.filter(Char::isDigit) })
    ClientMarketingField(dialog("perEndpointPerHour"), hourly, { hourly = it.filter(Char::isDigit) })
    ClientMarketingChoice(dialog("effect"), effect, listOf("read", "act").map { it to label("services.effect.$it") }) {
        effect = it
    }
    if (!web) ClientMarketingChoice(dialog("identity"), identity, listOf("none", "sender").map {
        it to label("services.identity.$it")
    }) { identity = it }
    if (mayAuto) NessieSwitchRow(dialog("approval"), ask, { ask = it })
    else PageNote(dialog("approvalManagerOnly"))
    val perDay = daily.toIntOrNull() ?: 0
    val perHour = hourly.toIntOrNull() ?: 0
    val webOrigins = origins.split(Regex("\\s+")).filter(String::isNotBlank)
    val capabilityReady = when (kind) {
        "calendar" -> calendarAccount.isNotEmpty() && calendar.isNotBlank() && operations.isNotEmpty()
        "connector" -> instance.isNotEmpty() && tools.isNotEmpty()
        else -> webOrigins.isNotEmpty()
    }
    val valid = name.isNotBlank() && procedure.isNotBlank() && capabilityReady && perDay in 1..20 &&
        perHour in 1..100 && fields.all { it.text("name").isNotBlank() }
    PageButton(label("common.save"), valid && actions.busy == null && grants.value != null) {
        val payload = when (kind) {
            "calendar" -> clientMarketingBody("kind" to kind, "accountId" to calendarAccount, "calendarId" to calendar,
                "operations" to JSONArray(operations))
            "connector" -> clientMarketingBody("kind" to kind, "instanceId" to instance, "toolNames" to JSONArray(tools))
            else -> clientMarketingBody("kind" to kind, "origins" to JSONArray(webOrigins))
        }
        val inputs = fields.map {
            val type = it.text("type")
            clientMarketingBody("name" to it.text("name"), "type" to type,
                "required" to it.optBoolean("required")).apply {
                if (type == "text") put("maxLength", it.optInt("maxLength", 200))
                if (type == "enum") put("options", JSONArray(it.accountStrings("options").filter(String::isNotBlank)))
            }
        }
        actions.submit("service", label("accounts.error")) {
            session.exchange(path, "PUT", clientMarketingBody("name" to name, "procedure" to procedure,
                "effect" to effect, "identity" to identity, "approval" to if (mayAuto && !ask) "automatic" else "ask",
                "fields" to JSONArray(inputs), "capability" to payload,
                "limits" to clientMarketingBody("perCustomerPerDay" to perDay, "perEndpointPerHour" to perHour)))
            actions.refresh()
            close()
        }
    }
    PageButton(label("common.cancel"), actions.busy == null, close)
    if (!fresh) PageButton(dialog("remove"), actions.busy == null) { removing = true }
    NessieConfirm(isPresented = removing, title = dialog("removeTitle"), message = dialog("removeBody"),
        confirmTitle = dialog("remove"), cancelTitle = label("common.cancel"),
        onDismiss = { removing = false }, onConfirm = {
            actions.submit("remove", label("accounts.error")) {
                session.exchange(path, "DELETE", clientMarketingBody("remove" to true))
                actions.refresh()
                close()
            }
        })
}
