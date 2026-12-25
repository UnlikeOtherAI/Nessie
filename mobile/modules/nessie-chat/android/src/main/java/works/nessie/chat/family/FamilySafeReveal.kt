package works.nessie.chat

import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.input.KeyboardType
import kotlinx.coroutines.delay
import works.nessie.ui.*

/**
 * One password behind Show and Copy (docs/secret-management-spec.md → "Showing a secret"). The
 * value lives here only, goes when the time the server set runs out or the app leaves the front,
 * and is asked for again each time. Copy never draws it.
 */
@Composable
internal fun FamilySafeReveal(session: PageSession, reference: String, purpose: String) {
    val context = LocalContext.current
    val visibility = visibleReadKey()
    val inFront by rememberUpdatedState(visibility != null)
    // Only the value goes when the app is left: reading a code from the email means coming back.
    var shown by remember(reference, visibility) { mutableStateOf<String?>(null) }
    var hideAfter by remember(reference) { mutableIntStateOf(0) }
    var copying by remember(reference) { mutableStateOf(false) }
    var copied by remember(reference) { mutableStateOf(false) }
    var method by remember(reference) { mutableStateOf("") }
    var challenge by remember(reference) { mutableStateOf("") }
    var secondFactor by remember(reference) { mutableStateOf(false) }
    var proof by remember(reference) { mutableStateOf("") }
    var factor by remember(reference) { mutableStateOf("") }
    var problem by remember(reference) { mutableStateOf("") }
    val actions = rememberActions()
    val idle = actions.busy == null

    fun word(key: String, vararg values: Pair<String, Any?>) = session.famHouse("safe.reveal.$key", *values)
    fun forget() {
        method = ""
        challenge = ""
        secondFactor = false
        proof = ""
        factor = ""
        problem = ""
    }
    suspend fun send() {
        problem = ""
        proof = ""
        factor = ""
        challenge = ""
        try {
            val sent = session.sendSecretCode()
            challenge = sent.id
            secondFactor = sent.secondFactor
            if (challenge.isEmpty()) problem = "verify.failed"
        } catch (error: PageFailure) {
            problem = if (secretRefusal(error) == SecretRefusal.VerificationUnavailable) "verify.unavailable"
            else "verify.failed"
        }
    }

    suspend fun read() {
        try {
            val secret = session.readSecret(reference)
            if (!inFront) return
            if (secret == null) {
                problem = "failed"
                return
            }
            val value = secret.value
            val seconds = secret.hideAfterSeconds
            hideAfter = seconds
            if (!copying) shown = value
            else {
                if (SecretClipboard.copy(context, value, seconds)) copied = true else problem = "copyFailed"
            }
        } catch (error: PageFailure) {
            when (secretRefusal(error)) {
                SecretRefusal.VerificationRequired -> {
                    method = secretMethod(error)
                    if (method == "sso_code") send()
                }
                SecretRefusal.RateLimited -> problem = "rateLimited"
                SecretRefusal.Denied -> problem = "denied"
                else -> problem = "failed"
            }
        }
    }

    fun ask(copy: Boolean) {
        problem = ""
        copied = false
        copying = copy
        actions.submitRecovering("family-safe-reveal", { _ -> problem = "failed"; "" }) { read() }
    }

    fun verify() {
        val asked = method
        val body = secretProof(asked, proof, challenge, factor.takeIf { secondFactor })
        proof = ""
        factor = ""
        problem = ""
        actions.submitRecovering("family-safe-verify", { error ->
            problem = if (secretRefusal(error) != SecretRefusal.WrongProof) "verify.failed"
            else if (asked == "password") "verify.wrongPassword" else "verify.wrongCode"
            ""
        }) {
            session.verifySecretReveal(body)
            forget()
            read()
        }
    }

    NessiePageMargin {
        val value = shown
        if (value != null) {
            NessieCodeBlock(value)
            NessieNotice(word("hidesItself", "seconds" to hideAfter), tone = NessieTone.Info)
        }
        NessieButtonRow {
            if (value == null) {
                NessieButton(
                    word("show"), { ask(false) }, size = NessieButtonSize.Compact, enabled = idle,
                )
            } else NessieButton(word("hide"), { shown = null }, size = NessieButtonSize.Compact)
            NessieButton(
                word(if (copied) "copied" else "copy"), { ask(true) }, size = NessieButtonSize.Compact,
                enabled = idle,
            )
        }
        if (problem.isNotEmpty() && method.isEmpty()) NessieNotice(word(problem), tone = NessieTone.Danger)
    }

    val ready = if (method == "password") proof.isNotEmpty()
    else challenge.isNotEmpty() && isSecretCode(proof) && (!secondFactor || isSecretCode(factor))
    NessieSheet(
        title = word("verify.title"),
        isPresented = method.isNotEmpty(),
        onClose = { forget() },
        confirm = if (method == "unavailable") null
        else NessieSheetAction(word("verify.confirm"), enabled = idle && ready, isLoading = !idle) { verify() },
    ) {
        NessiePageMargin {
            val intro = if (method == "unavailable") "verify.unavailable" else "verify.intro"
            NessieNotice(word(intro), tone = NessieTone.Info)
            val numbers = KeyboardOptions(keyboardType = KeyboardType.NumberPassword)
            if (method == "password") {
                NessieFormField(word("verify.password"), isRequired = true) {
                    NessieTextField(
                        proof, { proof = it }, "", isSecure = true,
                        keyboardOptions = KeyboardOptions(
                            autoCorrectEnabled = false, keyboardType = KeyboardType.Password,
                        ),
                    )
                }
            } else if (method == "sso_code") {
                NessieNotice(
                    word(if (challenge.isEmpty()) "verify.codeDescribe" else "verify.codeSent"),
                    tone = NessieTone.Info,
                )
                NessieFormField(word("verify.code"), isRequired = true) {
                    NessieTextField(proof, { proof = it }, "", keyboardOptions = numbers)
                }
                if (secondFactor) NessieFormField(word("verify.authenticator"), isRequired = true) {
                    NessieTextField(factor, { factor = it }, "", isSecure = true, keyboardOptions = numbers)
                }
                NessieButton(word("verify.resend"), {
                    actions.submitRecovering("family-safe-send", { _ -> problem = "verify.failed"; "" }) { send() }
                }, enabled = idle)
            }
            if (problem.isNotEmpty()) NessieNotice(word(problem), tone = NessieTone.Danger)
        }
    }

    LaunchedEffect(shown != null) {
        if (shown != null) {
            delay(hideAfter * 1000L)
            shown = null
        }
    }
    LaunchedEffect(copied) {
        if (copied) {
            delay(1800)
            copied = false
        }
    }
}
