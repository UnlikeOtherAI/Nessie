package works.nessie.chat

import androidx.compose.runtime.*
import androidx.compose.ui.text.input.KeyboardType
import org.json.JSONObject
import works.nessie.ui.*

@Composable
internal fun ClientsAccountServiceEditor(
    session: PageSession,
    path: String,
    endpoint: JSONObject,
    service: JSONObject,
    canAuto: Boolean,
    actions: PageActions,
    close: () -> Unit,
) {
    fun label(key: String, vararg args: Pair<String, Any?>) = clientsAccountsCopy(session, key, *args)
    fun dialog(key: String, vararg args: Pair<String, Any?>) = label("services.dialog.$key", *args)
    val provider = endpoint.text("provider")
    val web = provider == "web"
    val fresh = service.id.isEmpty()
    var draft by remember {
        mutableStateOf(if (fresh) AccountsServiceDraft.fresh(provider, canAuto) else AccountsServiceDraft.of(service))
    }
    var tried by remember { mutableStateOf(false) }
    var removing by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    // A new service says what is wrong once Add is pressed; an existing one as it is changed.
    val issues = if (fresh && !tried) emptyList() else draft.check(provider).issues
    fun problem(at: String) = issues.firstOrNull { it.at == at }?.let {
        label("services.issues.$at.${it.code}", "value" to it.value)
    }
    fun write(id: String, method: String, body: JSONObject) {
        error = null
        actions.submitRecovering(id, { failure ->
            accountsServiceRefusal(session, failure).also { error = it }
        }) {
            session.exchange(path, method, body)
            actions.refresh()
            close()
        }
    }
    LaunchedEffect(Unit) { actions.clearError() }
    val leave = { if (actions.busy == null) { actions.clearError(); close() } }
    val title = dialog(if (fresh) "addTitle" else "editTitle", "name" to service.text("name"))
    NessieSheet(title, isPresented = true, onClose = leave, size = NessieSheetSize.Large) {
        AccountsField(dialog("name"), draft.name, { draft = draft.copy(name = it) }, error = problem("name"),
            placeholder = dialog("namePlaceholder"))
        AccountsField(dialog("procedure"), draft.procedure, { draft = draft.copy(procedure = it) },
            help = dialog("procedureHelp"), error = problem("procedure"),
            placeholder = dialog("procedurePlaceholder"), multiline = true)
        AccountsServiceFieldsEditor(session, draft.fields, issues) { draft = draft.copy(fields = it) }
        AccountsServiceCapabilityEditor(session, draft, actions) { draft = it }
        problem("capability")?.let { AccountsWarning(it, NessieTone.Danger) }
        val effects = listOf("read", "act").map { it to label("services.effect.$it") }
        ClientMarketingChoice(dialog("effect"), draft.effect, effects) {
            draft = draft.choose(it, canAuto)
        }
        if (!web) ClientMarketingChoice(dialog("identity"), draft.identity, listOf("sender", "none").map {
            it to label("services.identity.$it")
        }) { draft = draft.copy(identity = it) }
        PageNote(if (web) dialog("webSender") else dialog("identityHelp.${draft.identity}"))
        problem("identity")?.let { AccountsWarning(it, NessieTone.Danger) }
        NessieSwitchRow(dialog("approval"), draft.approval == "ask", {
            draft = draft.copy(approval = if (it) "ask" else "automatic", approvalChosen = true)
        }, lockedReason = if (!canAuto && draft.approval == "ask") dialog("approvalManagerOnly") else null)
        PageNote(dialog("approvalHelp.${draft.approval}"))
        if (!canAuto && draft.approval != "ask") PageNote(dialog("approvalManagerOnly"))
        NessieSection(title = dialog("more")) {
            AccountsField(dialog("perCustomerPerDay"), draft.daily, { draft = draft.copy(daily = it) },
                keyboard = KeyboardType.Number)
            AccountsField(dialog("perEndpointPerHour"), draft.hourly, { draft = draft.copy(hourly = it) },
                help = dialog("limitsHelp", "customer" to 20, "channel" to 100), error = problem("limits"),
                keyboard = KeyboardType.Number)
        }
        problem("form")?.let { AccountsWarning(it, NessieTone.Danger) }
        error?.let { AccountsWarning(it, NessieTone.Danger) }
        PageButton(if (!fresh) label("common.save") else dialog(if (actions.busy != null) "creating" else "create"),
            actions.busy == null) {
            tried = true
            draft.check(provider).payload?.let { write("service", "PUT", it) }
        }
        PageButton(label("common.cancel"), actions.busy == null, onClick = leave)
        if (!fresh) PageButton(dialog("remove"), actions.busy == null) { removing = true }
        NessieConfirm(isPresented = removing, title = dialog("removeTitle", "name" to service.text("name")),
            message = dialog("removeBody"), confirmTitle = dialog("remove"), cancelTitle = label("common.cancel"),
            onDismiss = { removing = false },
            onConfirm = { write("remove", "DELETE", clientMarketingBody("remove" to true)) })
    }
}
