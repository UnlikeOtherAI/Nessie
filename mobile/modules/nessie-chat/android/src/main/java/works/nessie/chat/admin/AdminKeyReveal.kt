package works.nessie.chat

import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import org.json.JSONObject
import works.nessie.ui.*

private enum class RevealAction { Read, Send, Verify }

/** Only the reference and labels cross the screen bridge. The view owns the response, never a saved draft. */
@Composable
internal fun AdminKeyReveal(session: PageSession, item: JSONObject) {
    if (session.uri.path !in listOf("/admin/security", "/settings/security") ||
        !item.id.matches(Regex("sec_[a-f0-9]{32}"))) return
    val visibility = visibleReadKey() ?: return
    if (!pageCanAcknowledge()) return
    key(session.route.owner, visibility, item.id) {
        KeyActions(session, item)
    }
}

@Composable
private fun KeyActions(session: PageSession, item: JSONObject) {
    val words = item.obj("words")
    val context = LocalContext.current
    var action by remember { mutableStateOf<RevealAction?>(null) }
    var copying by remember { mutableStateOf(false) }
    var copied by remember { mutableStateOf(false) }
    var shown by remember { mutableStateOf<String?>(null) }
    var hideAfter by remember { mutableStateOf(0) }
    var method by remember { mutableStateOf("") }
    var challenge by remember { mutableStateOf("") }
    var secondFactor by remember { mutableStateOf(false) }
    var factor by remember { mutableStateOf("") }
    var proof by remember { mutableStateOf("") }
    var problem by remember { mutableStateOf("") }
    val idle = action == null
    val password = method == "password"
    SecretOnScreen(shown != null || method.isNotEmpty())
    fun clearVerification() {
        proof = ""
        factor = ""
        challenge = ""
        secondFactor = false
        method = ""
        problem = ""
    }
    fun read(copy: Boolean) {
        if (!idle) return
        copied = false
        copying = copy
        action = RevealAction.Read
    }

    NessiePageMargin {
        NessieFormField(item.text("label")) {
            if (method.isNotEmpty()) {
                NessieNotice(words.text(if (method == "unavailable") "unavailable" else "intro"), tone = NessieTone.Info)
                if (password || method == "sso_code") {
                    if (password || challenge.isNotEmpty()) {
                        NessieFormField(words.text(if (password) "password" else "code"), isRequired = true) {
                            NessieTextField(proof, { proof = it }, "", isSecure = true, enabled = idle)
                        }
                        if (secondFactor) {
                            NessieFormField(words.text("authenticator"), isRequired = true) {
                                NessieTextField(factor, { factor = it }, "", isSecure = true, enabled = idle)
                            }
                        }
                    }
                    if (!password) NessieButton(words.text("resend"), { action = RevealAction.Send },
                        enabled = idle, variant = NessieButtonVariant.Secondary)
                    val ready = if (password) proof.isNotEmpty() else challenge.isNotEmpty() &&
                        isSecretCode(proof) && (!secondFactor || isSecretCode(factor))
                    NessieButton(words.text("confirm"), { action = RevealAction.Verify }, enabled = idle && ready)
                }
                NessieButton(words.text("cancel"), { action = null; clearVerification() },
                    variant = NessieButtonVariant.Secondary)
            } else {
                val value = shown
                if (value != null) {
                    NessieCodeBlock(value)
                    NessieNotice(words.text("hidesItself"), tone = NessieTone.Info)
                    NessieButton(words.text("hide"), { shown = null }, variant = NessieButtonVariant.Secondary)
                } else NessieButton(words.text("show"), { read(false) },
                    enabled = idle, variant = NessieButtonVariant.Secondary)
                NessieButton(words.text(if (copied) "copied" else "copy"), { read(true) },
                    enabled = idle, variant = NessieButtonVariant.Secondary)
            }
            if (problem.isNotEmpty()) NessieNotice(words.text(problem), tone = NessieTone.Danger)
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
    LaunchedEffect(action) {
        val current = action ?: return@LaunchedEffect
        problem = ""
        try {
            when (current) {
                RevealAction.Send -> {
                    proof = ""
                    factor = ""
                    challenge = ""
                    val sent = session.sendSecretCode()
                    challenge = sent.id
                    secondFactor = sent.secondFactor
                    if (challenge.isEmpty()) problem = "verificationFailed"
                    action = null
                }
                RevealAction.Verify -> {
                    val body = secretProof(method, proof, challenge, factor.takeIf { secondFactor })
                    proof = ""
                    factor = ""
                    session.verifySecretReveal(body)
                    clearVerification()
                    action = RevealAction.Read
                }
                RevealAction.Read -> {
                    val read = session.readSecret(item.id)
                    val value = read?.value
                    hideAfter = (read?.hideAfterSeconds ?: 0).coerceAtMost(30)
                    if (value == null) problem = "failed"
                    else if (!copying) shown = value
                    else if (SecretClipboard.copy(context, value, SecretClipboard.CARRY_SECONDS)) copied = true
                    else problem = "copyFailed"
                    action = null
                }
            }
        } catch (error: CancellationException) {
            throw error
        } catch (error: Exception) {
            action = null
            when (secretRefusal(error)) {
                SecretRefusal.VerificationRequired -> {
                    shown = null
                    method = secretMethod(error)
                    if (method == "sso_code") action = RevealAction.Send
                }
                SecretRefusal.WrongProof -> problem = if (password) "wrongPassword" else "wrongCode"
                SecretRefusal.VerificationUnavailable -> problem = "unavailable"
                SecretRefusal.RateLimited -> problem = "rateLimited"
                SecretRefusal.Denied -> {
                    shown = null
                    problem = "denied"
                }
                SecretRefusal.Failed ->
                    problem = if (current == RevealAction.Read) "failed" else "verificationFailed"
            }
        }
    }
}

/** A one-time secret belongs to this visible trigger only. Never save it in drafts or send it to the shell. */
@Composable
internal fun AdminWebhookSecret(session: PageSession, item: JSONObject, busy: MutableState<Boolean>) {
    if (session.uri.path != "/admin/automations/triggers/" + item.id ||
        !item.id.matches(Regex("[a-fA-F0-9]{8}(-[a-fA-F0-9]{4}){3}-[a-fA-F0-9]{12}"))) return
    val visibility = visibleReadKey() ?: return
    if (!pageCanAcknowledge()) return
    key(session.route.owner, visibility, item.id) {
        val words = item.obj("words")
        val context = LocalContext.current
        var requested by remember { mutableStateOf(false) }
        var failed by remember { mutableStateOf(false) }
        var copied by remember { mutableStateOf(false) }
        var value by remember { mutableStateOf<String?>(null) }
        SecretOnScreen(value != null)
        NessiePageMargin {
            NessieFormField(item.text("label")) {
                val secret = value
                if (failed) NessieNotice(words.text("failed"), tone = NessieTone.Danger)
                if (secret != null) {
                    NessieCodeBlock(secret)
                    NessieButton(words.text(if (copied) "copied" else "copy"), {
                        copied = SecretClipboard.copy(context, secret, SecretClipboard.CARRY_SECONDS)
                    }, variant = NessieButtonVariant.Secondary)
                } else NessieButton(words.text("issue"), {
                    busy.value = true
                    failed = false
                    requested = true
                }, enabled = !busy.value)
            }
        }
        DisposableEffect(Unit) { onDispose { busy.value = false } }
        LaunchedEffect(requested) {
            if (!requested) return@LaunchedEffect
            try {
                val result = session.post("/api/v1/workflows/triggers/" + item.id + "/webhook-secret", JSONObject())
                value = (result.opt("secret") as? String)?.takeIf { it.isNotEmpty() }
                failed = value == null
            } catch (error: CancellationException) {
                throw error
            } catch (_: Exception) {
                failed = true
            } finally {
                requested = false
                busy.value = false
            }
        }
    }
}
