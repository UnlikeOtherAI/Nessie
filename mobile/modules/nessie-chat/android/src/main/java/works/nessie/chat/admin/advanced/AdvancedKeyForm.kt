package works.nessie.chat

import android.net.Uri
import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

private val keyName = Regex("[A-Z][A-Z0-9_]*")
private val addressScheme = Regex("^[A-Za-z][A-Za-z0-9+.-]*:")

private fun webAddress(typed: String): String {
    val address = typed.trim()
    return if (address.isEmpty() || addressScheme.containsMatchIn(address)) address else "https://$address"
}

/** What is typed about a key. The value stays in this form only and is never kept. */
private class AdvancedKeyDraft(private val session: AdminSession, private val item: AdvancedKey?) {
    var name by mutableStateOf(item?.name.orEmpty())
    var description by mutableStateOf(item?.raw?.text("description").orEmpty())
    var userName by mutableStateOf(item?.raw?.text("userName").orEmpty())
    var address by mutableStateOf(item?.raw?.text("webAddress").orEmpty())
    var note by mutableStateOf(item?.raw?.text("note").orEmpty())
    var value by mutableStateOf("")
    var scope by mutableStateOf("personal")
    var project by mutableStateOf("")
    var locked by mutableStateOf(false)
    var tried by mutableStateOf(false)
    var nameTaken by mutableStateOf(false)

    private val normalName get() = name.trim().uppercase()

    val nameError: String? get() = when {
        nameTaken -> session.adminText("settings.secrets.nameTaken")
        !tried -> null
        normalName.isEmpty() -> session.adminText("settings.secrets.keyRequired")
        !keyName.matches(normalName) -> session.adminText("settings.secrets.keyInvalid")
        else -> null
    }

    val valueError: String? get() =
        if (tried && item == null && value.isEmpty()) session.adminText("settings.secrets.valueRequired") else null

    val addressError: String? get() {
        val address = webAddress(address)
        if (!tried || address.isEmpty()) return null
        val url = Uri.parse(address)
        val web = url.scheme?.lowercase() in listOf("http", "https") && !url.host.isNullOrEmpty()
        return if (web) null else session.adminText("settings.secrets.webAddressInvalid")
    }

    val projectError: String? get() = if (tried && item == null && scope == "project" && project.isEmpty()) {
        session.adminText("settings.secrets.projectRequired")
    } else null

    val valid get() = listOf(nameError, valueError, addressError, projectError).all { it == null }

    private fun filled(text: String): Any = text.trim().ifEmpty { null } ?: JSONObject.NULL

    fun details(): JSONObject = JSONObject().put("description", filled(description)).put("name", normalName)
        .put("note", filled(note)).put("userName", filled(userName)).put("webAddress", filled(webAddress(address)))

    fun created(): JSONObject {
        val body = JSONObject().put("name", normalName).put("scopeType", scope).put("value", value)
        when (scope) {
            "project" -> body.put("scopeId", project)
            "team" -> body.put("scopeId", session.viewer.teamId)
            "organization" -> body.put("scopeId", session.viewer.organizationId)
        }
        if (locked && scope != "personal") body.put("locked", true)
        if (userName.isNotBlank()) body.put("userName", userName.trim())
        if (address.isNotBlank()) body.put("webAddress", webAddress(address))
        if (note.isNotBlank()) body.put("note", note.trim())
        return body
    }
}

/** Saves a new key, or the details and the value of one that exists. */
@Composable
internal fun AdvancedKeyForm(
    session: AdminSession, projects: List<JSONObject>, item: AdvancedKey? = null, saved: () -> Unit,
) {
    val actions = rememberAdvancedActions(session)
    val draft = remember { AdvancedKeyDraft(session, item) }
    AdvancedNotice(
        if (item == null) session.adminText("settings.secrets.createDescription")
        else session.adminText("settings.secrets.editDescription"),
    )
    KeyFields(session, draft, item == null)
    if (item == null) Audience(session, draft, projects)
    AdvancedOutcome(actions)
    AdvancedButton(
        when {
            actions.busy != null -> session.adminText("settings.common.saving")
            item == null -> session.adminText("settings.secrets.saveSecurely")
            else -> session.adminText("settings.secrets.saveChanges")
        },
        variant = NessieButtonVariant.Primary, loading = actions.busy != null,
    ) {
        draft.tried = true
        if (draft.valid) save(session, actions, draft, item, saved)
    }
}

private fun save(
    session: AdminSession, actions: AdvancedActions, draft: AdvancedKeyDraft, item: AdvancedKey?, saved: () -> Unit,
) {
    if (item == null) {
        val body = draft.created()
        return actions.run("save", session.adminText("settings.secrets.saveFailed")) {
            session.post("/api/v1/workflows/secrets", body)
            draft.value = ""
            saved()
        }
    }
    val path = "/api/v1/workflows/secrets/" + segment(item.reference)
    val details = draft.details()
    val value = draft.value
    actions.run("save", session.adminText("settings.secrets.updateFailed"), recover = { refusal ->
        draft.value = ""
        if (advancedCode(refusal) == "SECRET_NAME_TAKEN") {
            draft.nameTaken = true
            session.adminText("settings.secrets.nameTaken")
        } else null
    }) {
        session.patch(path, details)
        if (value.isNotEmpty()) session.post("$path/rotate", JSONObject().put("value", value))
        draft.value = ""
        saved()
    }
}

@Composable
private fun KeyFields(session: AdminSession, draft: AdvancedKeyDraft, fresh: Boolean) {
    AdvancedInput(
        session.adminText("settings.secrets.secretKey"), draft.name,
        {
            draft.name = it
            draft.nameTaken = false
        },
        placeholder = session.adminText("settings.secrets.keyPlaceholder"), required = true,
        help = session.adminText("settings.secrets.keyHelp"), error = draft.nameError, code = true,
    )
    if (!fresh) AdvancedInput(
        session.adminText("settings.secrets.description"), draft.description, { draft.description = it.take(1_000) },
    )
    AdvancedInput(
        if (fresh) session.adminText("settings.secrets.value") else session.adminText("settings.secrets.newValue"),
        draft.value, { draft.value = it }, required = fresh,
        help = if (fresh) null else session.adminText("settings.secrets.newValueHelp"), error = draft.valueError,
        secure = true,
    )
    AdvancedInput(
        session.adminText("settings.secrets.userName"), draft.userName, { draft.userName = it.take(200) },
    )
    AdvancedInput(
        session.adminText("settings.secrets.webAddress"), draft.address, { draft.address = it.take(2_048) },
        error = draft.addressError, code = true,
    )
    AdvancedLongInput(session.adminText("settings.secrets.note"), draft.note, { draft.note = it.take(1_000) })
}

@Composable
private fun Audience(session: AdminSession, draft: AdvancedKeyDraft, projects: List<JSONObject>) {
    if (session.viewer.isOwnerOrAdmin) AdvancedChoice(
        session.adminText("settings.secrets.availableTo"), draft.scope, { draft.scope = it },
        listOf("personal", "project", "team", "organization")
            .filter { it != "team" || session.viewer.teamId.isNotEmpty() }
            .map { NessieOption(it, session.adminText("settings.secrets.audience." + it)) },
    ) else AdvancedNotice(
        session.adminText(
            "settings.secrets.withheldScope",
            "scopes" to listOf("project", "team", "organization").joinToString { AdvancedKey.scopeName(session, it) },
        ),
    )
    if (draft.scope == "project") AdvancedField(
        session.adminText("settings.secrets.project"), required = true, error = draft.projectError,
    ) {
        NessieSelect(
            session.adminText("settings.secrets.chooseProject"), draft.project.ifEmpty { null }, { draft.project = it },
            projects.map { NessieOption(it.id, it.text("name")) }, hasError = draft.projectError != null,
        )
    }
    if (draft.scope != "personal") NessieSection {
        NessieSwitchRow(
            session.adminText("settings.secrets.lockLabel"), draft.locked, { draft.locked = it },
            detail = session.adminText("settings.secrets.lockCopy"),
        )
    }
}
