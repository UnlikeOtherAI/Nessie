package works.nessie.chat

import android.net.Uri
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import org.json.JSONObject
import java.text.Collator
import java.text.Normalizer
import works.nessie.ui.*

/**
 * A login in the Safe is one secret of the parents' project: its value is the password, what it is
 * for is its description, and the user name, web address and note are the secret's own fields
 * (`admin/src/family/safe/safe-model.ts`). No read returns a password; Show asks for it.
 */
internal data class FamilyLogin(val secret: JSONObject) {
    val id: String get() = secret.text("reference")
    val purpose: String
        get() = secret.text("description").trim().ifEmpty { secret.text("provider").ifEmpty { secret.text("name") } }
    val userName: String get() = secret.text("userName")
    val webAddress: String get() = secret.text("webAddress")
    val note: String get() = secret.text("note")
    val manageable: Boolean get() = secret.optBoolean("viewerMayManage")

    companion object {
        fun all(secrets: List<JSONObject>, project: String, collator: Collator): List<FamilyLogin> = secrets.filter {
            it.text("scopeType") == "project" && it.text("scopeId") == project && it.text("status") == "active"
        }.map(::FamilyLogin).sortedWith { one, other -> collator.compare(one.purpose, other.purpose) }

        private val marks = Regex("""\p{M}+""")
        private val scheme = Regex("^[A-Za-z][A-Za-z0-9+.-]*:")

        /**
         * The secret's key: `LOGIN_`, what it is for in capitals, and a random tail, so two logins
         * for the same thing never collide. A family never sees it.
         */
        fun secretName(purpose: String): String {
            val plain = Normalizer.normalize(purpose, Normalizer.Form.NFD).replace(marks, "").uppercase()
            val stem = plain.map { if (it in 'A'..'Z' || it in '0'..'9') it else '_' }.joinToString("")
                .split('_').filter { it.isNotEmpty() }.joinToString("_").take(60)
            val letters = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ"
            val tail = (0 until 6).map { letters.random() }.joinToString("")
            return listOf("LOGIN", stem, tail).filter { it.isNotEmpty() }.joinToString("_")
        }

        /** A web address as it is kept: with `https://` when none was typed. Null when it is no address. */
        fun address(typed: String): String? {
            val trimmed = typed.trim()
            if (trimmed.isEmpty()) return ""
            val whole = if (scheme.containsMatchIn(trimmed)) trimmed else "https://$trimmed"
            val uri = runCatching { Uri.parse(whole) }.getOrNull() ?: return null
            return whole.takeIf { uri.scheme?.lowercase() in setOf("http", "https") && !uri.host.isNullOrEmpty() }
        }
    }
}

/** The family's words for the reveal control, by the control's own names for them. */
private fun PageSession.revealWord(key: String): String = when (key) {
    "show", "hide", "copy", "copied", "hidesItself", "denied", "rateLimited", "failed", "copyFailed" ->
        fam("safe.reveal.$key")
    "verificationFailed" -> fam("safe.reveal.verify.failed")
    else -> fam("safe.reveal.verify.$key")
}

/**
 * The Safe's logins: each with who signs in and where, its password behind Show and Copy, and for
 * whoever may manage it Edit and Remove.
 */
@Composable
internal fun FamilySafeLogins(session: PageSession, projectId: String) {
    val actions = rememberActions()
    val scope = rememberCoroutineScope()
    val read = readPage(projectId, actions.version) {
        FamilyLogin.all(
            session.projRows("/api/v1/workflows/secrets"), projectId, Collator.getInstance(session.copy.locale))
    }
    val logins = read.value
    var adding by remember { mutableStateOf(false) }
    var editing by remember { mutableStateOf<FamilyLogin?>(null) }
    var removing by remember { mutableStateOf<FamilyLogin?>(null) }
    var refusal by remember { mutableStateOf<String?>(null) }
    when {
        logins == null && read.failed -> NessieErrorState(session.fam("safe.logins.error"), onRetry = actions::refresh)
        logins == null -> NessieSkeleton()
        else -> {
            NessiePageMargin {
                NessieButton(
                    session.fam("safe.logins.add"), { adding = true }, icon = NessieIconName.Plus,
                    variant = NessieButtonVariant.Primary)
            }
            refusal?.let { FamilyRefusalLine(it) }
            if (logins.isEmpty()) NessieEmptyState(session.fam("safe.logins.emptyParent"), icon = NessieIconName.Key)
            logins.forEach { login ->
                key(login.id) {
                    NessieSection(Modifier.testTag("family.safe.login"), title = login.purpose) {
                        if (login.userName.isNotEmpty()) NessieValueRow(session.fam("safe.login.userName"), login.userName)
                        if (login.webAddress.isNotEmpty()) NessieValueRow(session.fam("safe.login.url"), login.webAddress)
                        if (login.note.isNotEmpty()) NessieValueRow(session.fam("safe.login.note"), login.note)
                        // The password's own block: clear of the rows above and the actions below.
                        Box(Modifier.padding(vertical = NessieSpace.s8)) {
                            KeyReveal(session, login.id, session.fam("safe.login.password")) { session.revealWord(it) }
                        }
                        if (login.manageable) {
                            FamilyCardBlock {
                                NessieButtonRow {
                                    NessieButton(
                                        session.fam("safe.logins.edit"), { editing = login }, icon = NessieIconName.Pencil,
                                        variant = NessieButtonVariant.Plain, size = NessieButtonSize.Compact)
                                    NessieButton(
                                        session.fam("safe.logins.remove"), { removing = login },
                                        icon = NessieIconName.Trash, variant = NessieButtonVariant.Plain,
                                        size = NessieButtonSize.Compact, destructive = true)
                                }
                            }
                        }
                    }
                }
            }
        }
    }
    if (adding || editing != null) {
        FamilyLoginSheet(session, projectId, editing) { saved ->
            adding = false
            editing = null
            if (saved) actions.refresh()
        }
    }
    val leaving = removing
    NessieConfirm(
        leaving != null, session.fam("safe.logins.removeTitle", "login" to leaving?.purpose.orEmpty()),
        session.fam("safe.logins.remove"), session.fam("safe.logins.keep"),
        onConfirm = {
            removing = null
            refusal = null
            if (leaving != null) scope.launch {
                val done = familyTry {
                    session.post("/api/v1/workflows/secrets/${segment(leaving.id)}/revoke", JSONObject())
                }
                if (done) actions.refresh()
                else refusal = session.fam("safe.logins.removeFailed", "login" to leaving.purpose)
            }
        },
        onDismiss = { removing = null },
        message = session.fam("safe.logins.removeBody"),
    )
}

/** Add a login, or change one. A changed login keeps its password unless a new one is typed. */
@Composable
private fun FamilyLoginSheet(session: PageSession, projectId: String, login: FamilyLogin?, close: (Boolean) -> Unit) {
    val scope = rememberCoroutineScope()
    var purpose by remember { mutableStateOf(login?.purpose.orEmpty()) }
    var userName by remember { mutableStateOf(login?.userName.orEmpty()) }
    var url by remember { mutableStateOf(login?.webAddress.orEmpty()) }
    // Never kept beyond this sheet, and cleared as soon as it has been sent.
    var password by remember { mutableStateOf("") }
    var note by remember { mutableStateOf(login?.note.orEmpty()) }
    var errors by remember { mutableStateOf(emptyMap<String, String>()) }
    var saving by remember { mutableStateOf(false) }
    val plain = KeyboardOptions(capitalization = KeyboardCapitalization.None, autoCorrectEnabled = false)

    fun save() {
        val forWhat = purpose.trim()
        val address = FamilyLogin.address(url)
        val found = buildMap {
            if (forWhat.isEmpty()) put("for", session.fam("safe.login.forRequired"))
            if (login == null && password.isEmpty()) put("password", session.fam("safe.login.passwordRequired"))
            if (address == null) put("url", session.fam("safe.login.urlInvalid"))
        }
        errors = found
        if (found.isNotEmpty()) return
        saving = true
        fun kept(text: String): Any = text.trim().ifEmpty { null } ?: JSONObject.NULL
        val fields = JSONObject().put("description", forWhat).put("userName", kept(userName))
            .put("webAddress", kept(address.orEmpty())).put("note", kept(note))
        val typed = password
        password = ""
        val secrets = "/api/v1/workflows/secrets"
        scope.launch {
            try {
                if (login != null) {
                    val path = "$secrets/${segment(login.id)}"
                    session.exchange(path, "PATCH", fields)
                    if (typed.isNotEmpty()) session.post("$path/rotate", JSONObject().put("value", typed))
                } else {
                    session.post(secrets, fields.put("name", FamilyLogin.secretName(forWhat)).put("value", typed)
                        .put("scopeType", "project").put("scopeId", projectId))
                }
                close(true)
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (error: Exception) {
                val unready = (error as? PageFailure)?.detail?.text("code") == "SECRETS_NOT_CONFIGURED"
                errors = mapOf("form" to session.fam(if (unready) "safe.login.notConfigured" else "safe.login.failed"))
            } finally {
                saving = false
            }
        }
    }

    NessieSheet(
        login?.let { session.fam("safe.login.editTitle", "login" to it.purpose) } ?: session.fam("safe.login.addTitle"),
        true, { if (!saving) close(false) }, size = NessieSheetSize.Large,
        confirm = NessieSheetAction(
            session.fam(if (login == null) "safe.login.save" else "safe.login.saveChanges"), enabled = !saving,
            isLoading = saving, onClick = ::save),
    ) {
        FamilyStack {
            NessieFormField(session.fam("safe.login.for"), isRequired = true, error = errors["for"]) {
                NessieTextField(
                    purpose, { purpose = it }, session.fam("safe.login.forPlaceholder"), hasError = "for" in errors)
            }
            NessieFormField(session.fam("safe.login.userName")) {
                NessieTextField(userName, { userName = it }, "", keyboardOptions = plain)
            }
            NessieFormField(session.fam("safe.login.url"), error = errors["url"]) {
                NessieTextField(
                    url, { url = it }, "", hasError = "url" in errors,
                    keyboardOptions = plain.copy(keyboardType = KeyboardType.Uri))
            }
            NessieFormField(
                session.fam(if (login == null) "safe.login.password" else "safe.login.newPassword"),
                isRequired = login == null, help = if (login == null) null else session.fam("safe.login.keepPassword"),
                error = errors["password"],
            ) {
                NessieTextField(password, { password = it }, "", isSecure = true, hasError = "password" in errors)
            }
            NessieFormField(session.fam("safe.login.note")) {
                NessieTextArea(note, { note = it }, "", minLines = 2, maxLines = 6)
            }
        }
        errors["form"]?.let { FamilyRefusalLine(it) }
    }
}
