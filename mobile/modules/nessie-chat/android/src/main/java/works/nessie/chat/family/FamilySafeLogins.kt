package works.nessie.chat

import android.content.Intent
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.input.KeyboardType
import org.json.JSONObject
import works.nessie.ui.*

private const val FAMILY_SECRETS = "/api/v1/workflows/secrets"

/** The Safe's logins, each with its password behind Show and Copy. */
@Composable
internal fun FamilySafeLoginList(
    session: PageSession, actions: PageActions, projectId: String, say: (String) -> Unit,
) {
    val logins = familyUncachedRead(projectId, actions.version) { session.familySafeLogins(projectId) }
    var adding by remember { mutableStateOf(false) }
    var editing by remember { mutableStateOf<FamilySafeLogin?>(null) }
    var removing by remember { mutableStateOf<FamilySafeLogin?>(null) }
    val value = logins.value
    if (value == null) {
        if (logins.failed) {
            NessieErrorState(session.famHouse("safe.logins.error"), onRetry = { actions.refresh() })
        } else NessieSkeleton(variant = NessieSkeletonVariant.Detail)
        return
    }
    NessiePageMargin {
        NessieButton(
            session.famHouse("safe.logins.add"), { adding = true }, icon = NessieIconName.Plus,
            variant = NessieButtonVariant.Primary, fullWidth = true,
        )
    }
    if (value.isEmpty()) {
        NessieEmptyState(session.famHouse("safe.logins.emptyParent"), icon = NessieIconName.Lock)
    }
    value.forEach { login ->
        key(login.reference) {
            FamilySafeLoginRow(session, login, { editing = login }, { removing = login })
        }
    }
    if (adding || editing != null) {
        FamilySafeLoginSheet(session, projectId, editing, close = { adding = false; editing = null }) {
            adding = false
            editing = null
            actions.refresh()
        }
    }
    val asked = removing
    NessieConfirm(
        isPresented = asked != null,
        title = session.famHouse("safe.logins.removeTitle", "login" to asked?.purpose.orEmpty()),
        confirmTitle = session.famHouse("safe.logins.remove"),
        cancelTitle = session.famHouse("safe.logins.keep"),
        message = session.famHouse("safe.logins.removeBody"),
        onConfirm = {
            val login = asked ?: return@NessieConfirm
            actions.submitRecovering("family-safe-remove", { _ ->
                say(session.famHouse("safe.logins.removeFailed", "login" to login.purpose))
                ""
            }) {
                session.post("$FAMILY_SECRETS/${segment(login.reference)}/revoke", JSONObject())
                actions.refresh()
            }
        },
        onDismiss = { removing = null },
    )
}

@Composable
private fun FamilySafeLoginRow(
    session: PageSession, login: FamilySafeLogin, edit: () -> Unit, remove: () -> Unit,
) {
    val context = LocalContext.current
    NessieSection(title = login.purpose) {
        if (login.userName.isNotEmpty()) {
            NessieValueRow(session.famHouse("safe.login.userName"), login.userName)
        }
        if (login.webAddress.isNotEmpty()) {
            NessieValueRow(session.famHouse("safe.login.url"), login.webAddress)
            val link = familySafeLink(login.webAddress)
            if (link != null) NessiePageMargin {
                NessieLink(
                    session.famHouse("safe.documents.open"),
                    { context.openSystemChooser(Intent(Intent.ACTION_VIEW, link)) },
                    icon = NessieIconName.ExternalLink,
                )
            }
        }
        if (login.mayManage) FamilySafeReveal(session, login.reference, login.purpose)
        else NessieValueRow(session.famHouse("safe.login.password"), "••••••••")
        if (login.note.isNotEmpty()) NessieValueRow(session.famHouse("safe.login.note"), login.note)
        if (login.mayManage) NessiePageMargin {
            NessieButtonRow {
                NessieButton(session.famHouse("safe.logins.edit"), edit, size = NessieButtonSize.Compact)
                NessieButton(
                    session.famHouse("safe.logins.remove"), remove, size = NessieButtonSize.Compact,
                    destructive = true,
                )
            }
        }
    }
}

/** Add a login, or change one. An empty password on a change keeps the password it has. */
@Composable
private fun FamilySafeLoginSheet(
    session: PageSession, projectId: String, login: FamilySafeLogin?, close: () -> Unit, saved: () -> Unit,
) {
    val actions = rememberActions()
    var purpose by remember { mutableStateOf(login?.purpose.orEmpty()) }
    var userName by remember { mutableStateOf(login?.userName.orEmpty()) }
    var address by remember { mutableStateOf(login?.webAddress.orEmpty()) }
    var note by remember { mutableStateOf(login?.note.orEmpty()) }
    var password by remember { mutableStateOf("") }
    var tried by remember { mutableStateOf(false) }
    val name = purpose.trim().take(120)
    val normalized = familySafeAddress(address)
    val purposeError = if (name.isEmpty()) session.famHouse("safe.login.forRequired") else null
    val passwordError =
        if (login == null && password.isEmpty()) session.famHouse("safe.login.passwordRequired") else null
    val addressError =
        if (normalized.isNotEmpty() && familySafeLink(normalized) == null) {
            session.famHouse("safe.login.urlInvalid")
        } else null

    fun optional(text: String, limit: Int): Any = text.trim().take(limit).ifEmpty { JSONObject.NULL }
    fun save() {
        tried = true
        if (purposeError != null || passwordError != null || addressError != null) return
        actions.submitRecovering("family-safe-save", { error ->
            password = ""
            val code = (error as? PageFailure)?.detail?.text("code")
            session.famHouse(
                if (code == "SECRETS_NOT_CONFIGURED") "safe.login.notConfigured" else "safe.login.failed",
            )
        }) {
            val body = JSONObject().put("description", name).put("userName", optional(userName, 200))
                .put("webAddress", optional(normalized, 2048)).put("note", optional(note, 1000))
            if (login != null) {
                val path = "$FAMILY_SECRETS/${segment(login.reference)}"
                session.exchange(path, "PATCH", body)
                if (password.isNotEmpty()) session.post("$path/rotate", JSONObject().put("value", password))
            } else {
                body.put("name", familySafeSecretName(name)).put("scopeType", "project")
                    .put("scopeId", projectId).put("value", password)
                session.post(FAMILY_SECRETS, body)
            }
            password = ""
            saved()
        }
    }

    NessieSheet(
        title = if (login == null) session.famHouse("safe.login.addTitle")
        else session.famHouse("safe.login.editTitle", "login" to login.purpose),
        isPresented = true,
        onClose = close,
        confirm = NessieSheetAction(
            session.famHouse(if (login == null) "safe.login.save" else "safe.login.saveChanges"),
            enabled = actions.busy == null, isLoading = actions.busy != null,
        ) { save() },
    ) {
        NessiePageMargin {
            actions.error?.let { NessieNotice(it, tone = NessieTone.Danger) }
            NessieFormField(
                session.famHouse("safe.login.for"), isRequired = true, error = purposeError.takeIf { tried },
            ) {
                NessieTextField(purpose, { purpose = it }, session.famHouse("safe.login.forPlaceholder"))
            }
            NessieFormField(session.famHouse("safe.login.userName")) {
                NessieTextField(
                    userName, { userName = it }, "",
                    keyboardOptions = KeyboardOptions(autoCorrectEnabled = false),
                )
            }
            NessieFormField(session.famHouse("safe.login.url"), error = addressError.takeIf { tried }) {
                NessieTextField(
                    address, { address = it }, "example.com",
                    keyboardOptions = KeyboardOptions(autoCorrectEnabled = false, keyboardType = KeyboardType.Uri),
                )
            }
            NessieFormField(
                session.famHouse(if (login == null) "safe.login.password" else "safe.login.newPassword"),
                isRequired = login == null,
                help = if (login == null) null else session.famHouse("safe.login.keepPassword"),
                error = passwordError.takeIf { tried },
            ) {
                NessieTextField(
                    password, { password = it }, "", isSecure = true,
                    keyboardOptions = KeyboardOptions(
                        autoCorrectEnabled = false, keyboardType = KeyboardType.Password,
                    ),
                )
            }
            NessieFormField(session.famHouse("safe.login.note")) {
                NessieTextArea(note, { note = it }, "")
            }
        }
    }
}
