package works.nessie.chat

import androidx.compose.runtime.*
import androidx.compose.ui.text.input.KeyboardType
import org.json.JSONObject
import works.nessie.ui.*

@Composable
internal fun AccountsServiceFieldsEditor(
    session: PageSession,
    fields: List<AccountsServiceField>,
    issues: List<AccountsServiceIssue>,
    change: (List<AccountsServiceField>) -> Unit,
) {
    fun dialog(key: String, vararg args: Pair<String, Any?>) =
        clientsAccountsCopy(session, "services.dialog.$key", *args)
    NessieSection(title = dialog("fields")) {
        for ((index, field) in fields.withIndex()) key(field.key) {
            fun update(next: AccountsServiceField) = change(fields.map { if (it.key == field.key) next else it })
            val title = field.name.trim().ifEmpty { dialog("fieldNumbered", "number" to index + 1) }
            val issue = issues.firstOrNull { it.at == "fields" && it.field == field.key }
                ?.let { clientsAccountsCopy(session, "services.issues.fields.${it.code}") }
            AccountsField(dialog("fieldName", "number" to index + 1), field.name, { update(field.copy(name = it)) },
                error = issue, placeholder = dialog("fieldNamePlaceholder"))
            ClientMarketingChoice(dialog("fieldType", "name" to title), field.type,
                listOf("text", "date", "time", "integer", "enum").map { it to dialog("fieldTypes.$it") }) {
                update(field.copy(type = it))
            }
            NessieSwitchRow(dialog("fieldRequiredNamed", "name" to title), field.required, {
                update(field.copy(required = it))
            })
            if (field.type == "text") AccountsField(dialog("fieldMaxLength"), field.maxLength, {
                update(field.copy(maxLength = it))
            }, keyboard = KeyboardType.Number)
            if (field.type == "enum") AccountsField(dialog("fieldOptions", "name" to title), field.options, {
                update(field.copy(options = it))
            }, placeholder = dialog("fieldOptionsPlaceholder"), multiline = true)
            PageButton(dialog("removeField", "name" to title), fields.size > 1) {
                change(fields.filter { it.key != field.key })
            }
        }
        PageButton(dialog("addField"), fields.size < 20) {
            change(fields + AccountsServiceField((fields.maxOfOrNull { it.key } ?: 0) + 1))
        }
        PageNote(dialog("fieldsHelp"))
    }
}

/** What the job may use and nothing else: the team's browser, one app's tools or one calendar. */
@Composable
internal fun AccountsServiceCapabilityEditor(
    session: PageSession, draft: AccountsServiceDraft, actions: PageActions, change: (AccountsServiceDraft) -> Unit,
) {
    fun dialog(key: String) = clientsAccountsCopy(session, "services.dialog.$key")
    ClientMarketingChoice(dialog("capability"), draft.kind, listOf("team_browser", "connector", "calendar").map {
        it to dialog("kinds.$it")
    }) { change(draft.copy(kind = it)) }
    when (draft.kind) {
        "team_browser" -> AccountsField(dialog("origins"), draft.origins, { change(draft.copy(origins = it)) },
            help = dialog("originsHelp"), placeholder = "https://booking.example.com", multiline = true,
            keyboard = KeyboardType.Uri)
        "connector" -> AccountsConnectorPicker(session, draft, actions, change)
        else -> AccountsCalendarPicker(session, draft, actions, change)
    }
}

@Composable
private fun AccountsConnectorPicker(
    session: PageSession, draft: AccountsServiceDraft, actions: PageActions, change: (AccountsServiceDraft) -> Unit,
) {
    fun dialog(key: String) = clientsAccountsCopy(session, "services.dialog.$key")
    fun failed() = clientsAccountsCopy(session, "accounts.error")
    val apps = readPage("service-apps", actions.version) {
        session.get("/api/v1/integrations/apps?installed=true").rows("apps")
    }
    if (apps.failed) NessieErrorState(failed(), onRetry = actions::refresh)
    val installed = apps.value ?: return
    if (installed.isEmpty() && draft.instance.isEmpty()) {
        PageNote(dialog("noApps"))
        return
    }
    fun slug(app: JSONObject) = app.text("slug").ifEmpty { app.id }
    val current = draft.connection
    val retainedApp = current.text("appKey").takeIf { key -> key.isNotEmpty() && installed.none { slug(it) == key } }
    ClientMarketingChoice(dialog("app"), draft.app, listOf("" to dialog(
        if (draft.instance.isNotEmpty() && draft.app.isEmpty()) "currentConnection" else "chooseApp")) +
        listOfNotNull(retainedApp?.let { it to current.text("appName") }) +
        installed.map { slug(it) to it.clientMarketingLabel() }) { change(draft.copy(app = it)) }
    if (draft.app.isEmpty() && draft.instance.isEmpty()) return
    val detail = readPage("service-app" to draft.app, actions.version) {
        if (segment(draft.app).isEmpty()) JSONObject()
        else session.get("/api/v1/integrations/apps/${segment(draft.app)}")
    }
    if (detail.failed) NessieErrorState(failed(), onRetry = actions::refresh)
    val app = detail.value ?: return
    val connections = app.rows("connections")
    val inApp = connections.any { it.id == draft.instance }
    val tools = app.obj("capabilities").rows("tools")
    val retained = if (draft.instance.isEmpty() || inApp) emptyList() else
        listOf(draft.instance to current.text("accountName").ifEmpty { dialog("currentConnection") })
    ClientMarketingChoice(dialog("connection"), draft.instance,
        listOf("" to dialog("chooseAccount")) + retained + connections.clientMarketingOptions()) {
        change(if (it == draft.instance) draft
            else draft.copy(instance = it, tools = emptyList(), connection = JSONObject()))
    }
    if (inApp && tools.isNotEmpty()) {
        PageNote(dialog("tools"))
        for (tool in tools) {
            val name = tool.text("name")
            NessieSwitchRow(name, name in draft.tools, {
                change(draft.copy(tools = if (it) draft.tools + name else draft.tools - name))
            }, detail = tool.text("description").ifEmpty { null })
        }
    }
    val kept = draft.tools.filter { name -> !inApp || tools.none { it.text("name") == name } }
    if (kept.isNotEmpty()) PageNote(kept.joinToString(", "))
}

@Composable
private fun AccountsCalendarPicker(
    session: PageSession, draft: AccountsServiceDraft, actions: PageActions, change: (AccountsServiceDraft) -> Unit,
) {
    fun dialog(key: String) = clientsAccountsCopy(session, "services.dialog.$key")
    val accounts = readPage("service-calendars", actions.version) {
        session.get("$clientMarketingApi/connections").rows("connections").filter { it.text("provider") == "google" }
    }
    if (accounts.failed) NessieErrorState(clientsAccountsCopy(session, "accounts.error"), onRetry = actions::refresh)
    accounts.value?.let { rows ->
        if (rows.isEmpty()) PageNote(dialog("noCalendarAccounts"))
        else ClientMarketingChoice(dialog("calendarAccount"), draft.account,
            listOf("" to dialog("chooseAccount")) + rows.map { it.id to it.text("externalUserId") }) {
            change(draft.copy(account = it))
        }
    }
    AccountsField(dialog("calendarId"), draft.calendar, { change(draft.copy(calendar = it)) },
        help = dialog("calendarIdHelp"), keyboard = KeyboardType.Ascii)
    PageNote(dialog("operations"))
    for (operation in listOf("freebusy", "create")) {
        NessieSwitchRow(dialog("operationChoices.$operation"), operation in draft.operations, {
            change(draft.copy(operations = if (it) draft.operations + operation else draft.operations - operation))
        })
    }
}
