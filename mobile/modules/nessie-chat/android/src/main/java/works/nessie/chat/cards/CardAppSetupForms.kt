package works.nessie.chat

import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import org.json.JSONObject
import works.nessie.ui.*

/*
 * What an app setup card asks of a person: where an OAuth app signs in, an API key beside the app's own address,
 * and the person's own OAuth client. A secret lives only in its form and is cleared when it is sent.
 */

/** What every form of the card shares: what was typed, what is missing, and what the server refused. */
private class AppFields(val values: MutableMap<String, String>) {
    var errors by mutableStateOf(emptyMap<String, String>())
    var edited by mutableStateOf(emptySet<String>())
    fun shown(refused: Map<String, String>?) = refused.orEmpty().filterKeys { it !in edited } + errors
    fun set(key: String, value: String) {
        values[key] = value
        edit(key)
    }
    fun edit(key: String) {
        edited = edited + key
        errors = errors - key
    }
    fun checked(t: PageCopy, fields: List<JSONObject>, extra: Map<String, String> = emptyMap()): Map<String, String>? {
        val (sent, missing) = checkConnectionFields(t, fields, values)
        errors = missing + extra
        edited = emptySet()
        return sent.takeIf { errors.isEmpty() }
    }
}

@Composable
private fun appFields(key: Any, initial: Map<String, String>) = remember(key) {
    AppFields(mutableStateMapOf<String, String>().apply { putAll(initial) })
}

private val plainKeyboard = KeyboardOptions(
    capitalization = KeyboardCapitalization.None, autoCorrectEnabled = false, keyboardType = KeyboardType.Ascii)

@Composable
internal fun AppSignInFields(
    t: PageCopy, app: String, fields: List<JSONObject>, values: MutableMap<String, String>,
    refused: Map<String, String>?, busy: Boolean, send: (Map<String, String>) -> Unit,
) {
    val state = remember(app) { AppFields(values) }
    CardConnectionFieldInputs(t, fields, app, state.values, state.shown(refused), !busy, state::set)
    NessieButton(t("Continue to %@ sign-in", app), enabled = !busy, variant = NessieButtonVariant.Primary,
        onClick = { state.checked(t, fields)?.let(send) })
}

@Composable
internal fun AppKeyForm(
    t: PageCopy, requestId: String, fields: List<JSONObject>, app: String, initial: Map<String, String>,
    refused: Map<String, String>?, busy: Boolean, send: (String, Map<String, String>) -> Unit,
) {
    val state = appFields(requestId, initial)
    var secret by remember(requestId) { mutableStateOf("") }
    SecretOnScreen(secret.isNotEmpty())
    CardConnectionFieldInputs(t, fields, app, state.values, state.shown(refused), !busy, state::set)
    val error = state.errors["secret"]
    NessieFormField(t("API key"), isRequired = true, error = error) {
        NessieTextField(secret, { secret = it; state.edit("secret") }, "", isSecure = true,
            hasError = error != null, enabled = !busy, keyboardOptions = plainKeyboard)
    }
    NessieButton(t("Save and verify key"), enabled = !busy, variant = NessieButtonVariant.Primary, onClick = {
        val missing = if (secret.isBlank()) mapOf("secret" to t("Required")) else emptyMap()
        val values = state.checked(t, fields, missing) ?: return@NessieButton
        val sent = secret
        secret = ""
        send(sent, values)
    })
}

@Composable
internal fun AppClientForm(
    t: PageCopy, requestId: String, app: String, agent: String, fields: List<JSONObject>,
    initial: Map<String, String>, refused: Map<String, String>?, busy: Boolean,
    send: (String, String, Map<String, String>) -> Unit,
) {
    val state = appFields(requestId, initial)
    var clientId by remember(requestId) { mutableStateOf("") }
    var secret by remember(requestId) { mutableStateOf("") }
    SecretOnScreen(secret.isNotEmpty())
    CardConnectionFieldInputs(t, fields, app, state.values, state.shown(refused), !busy, state::set)
    val idError = state.errors["clientId"]
    NessieFormField(t("Client ID"), isRequired = true, error = idError) {
        NessieTextField(clientId, { clientId = it; state.edit("clientId") }, "", hasError = idError != null,
            enabled = !busy, keyboardOptions = plainKeyboard)
    }
    val secretError = state.errors["clientSecret"]
    NessieFormField(t("Client secret"), isRequired = true, error = secretError,
        help = t("%@ never sees the secret and it is not kept in this chat.", agent)) {
        NessieTextField(secret, { secret = it; state.edit("clientSecret") }, "", isSecure = true,
            hasError = secretError != null, enabled = !busy, keyboardOptions = plainKeyboard)
    }
    NessieButton(t(if (busy) "Saving…" else "Save and connect"), enabled = !busy,
        variant = NessieButtonVariant.Primary, onClick = {
            val missing = buildMap {
                if (clientId.isBlank()) put("clientId", t("Required"))
                if (secret.isBlank()) put("clientSecret", t("Required"))
            }
            val values = state.checked(t, fields, missing) ?: return@NessieButton
            val sent = secret.trim()
            secret = ""
            send(clientId.trim(), sent, values)
        })
}

/** The address a person registers in their own app, with a way to copy it. */
@Composable
internal fun CardRedirectUri(t: PageCopy, value: String) {
    if (value.isEmpty()) return
    val clipboard = LocalClipboardManager.current
    NessieInset {
        CardText(t("Redirect URI"), role = NessieTextRole.CaptionStrong)
        NessieText(value)
        NessieButton(t("Copy"), onClick = { clipboard.setText(AnnotatedString(value)) })
    }
}
