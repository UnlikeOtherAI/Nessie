package works.nessie.chat

import android.content.ClipData
import android.content.ClipboardManager
import android.os.PersistableBundle
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import org.json.JSONObject
import works.nessie.ui.*

private const val SECRET_ROOT = "/api/v1/workflows/secrets/"
private enum class RevealAction { Read, Send, Verify }

/** Only the reference and labels cross the screen bridge. The view owns the response, never a saved draft. */
@Composable
internal fun AdminKeyReveal(session: PageSession, item: JSONObject) {
    if (session.uri.path != "/admin/security") return
    val words = item.obj("words")
    KeyReveal(session, item.id, item.text("label")) { words.text(it) }
}

/**
 * Show and Copy for one secret, by its opaque reference (`sec_…`). `word` gives the screen's own
 * translated words for the control, by name (`show`, `copy`, `denied`…). What was read is dropped
 * whenever the screen is covered or the app leaves the foreground.
 */
@Composable
internal fun KeyReveal(session: PageSession, reference: String, label: String, word: (String) -> String) {
    if (!reference.matches(Regex("sec_[a-f0-9]{32}"))) return
    val visibility = visibleReadKey() ?: return
    if (!pageCanAcknowledge()) return
    key(session.route.owner, visibility, reference) {
        KeyActions(session, reference, label, word)
    }
}

@Composable
private fun KeyActions(session: PageSession, reference: String, label: String, word: (String) -> String) {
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
        NessieFormField(label) {
            if (method.isNotEmpty()) {
                NessieNotice(word(if (method == "unavailable") "unavailable" else "intro"), tone = NessieTone.Info)
                if (password || method == "sso_code") {
                    if (password || challenge.isNotEmpty()) {
                        NessieFormField(word(if (password) "password" else "code"), isRequired = true) {
                            NessieTextField(proof, { proof = it }, "", isSecure = true, enabled = idle)
                        }
                        if (secondFactor) {
                            NessieFormField(word("authenticator"), isRequired = true) {
                                NessieTextField(factor, { factor = it }, "", isSecure = true, enabled = idle)
                            }
                        }
                    }
                    if (!password) NessieButton(word("resend"), { action = RevealAction.Send },
                        enabled = idle, variant = NessieButtonVariant.Secondary)
                    val ready = if (password) proof.isNotEmpty() else challenge.isNotEmpty() &&
                        proof.matches(Regex("[0-9]{6}")) && (!secondFactor || factor.matches(Regex("[0-9]{6}")))
                    NessieButton(word("confirm"), { action = RevealAction.Verify }, enabled = idle && ready)
                }
                NessieButton(word("cancel"), { action = null; clearVerification() },
                    variant = NessieButtonVariant.Secondary)
            } else {
                val value = shown
                if (value != null) {
                    NessieCodeBlock(value)
                    NessieNotice(word("hidesItself").replace("{{seconds}}", hideAfter.toString()), tone = NessieTone.Info)
                }
                NessieButtonRow {
                    if (value != null) {
                        NessieButton(word("hide"), { shown = null }, variant = NessieButtonVariant.Secondary)
                    } else NessieButton(word("show"), { read(false) },
                        enabled = idle, variant = NessieButtonVariant.Secondary)
                    NessieButton(word(if (copied) "copied" else "copy"), { read(true) },
                        enabled = idle, variant = NessieButtonVariant.Secondary)
                }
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
    LaunchedEffect(action) {
        val current = action ?: return@LaunchedEffect
        problem = ""
        try {
            when (current) {
                RevealAction.Send -> {
                    proof = ""
                    factor = ""
                    challenge = ""
                    val data = session.post(SECRET_ROOT + "reveal-verification/challenge", JSONObject())
                    challenge = data.text("challengeId")
                    secondFactor = data.optBoolean("twoFactorRequired")
                    if (challenge.isEmpty()) problem = "verificationFailed"
                    action = null
                }
                RevealAction.Verify -> {
                    val body = if (password) JSONObject().put("currentPassword", proof)
                    else JSONObject().put("verification", JSONObject().put("challengeId", challenge)
                        .put("code", proof).apply { if (secondFactor) put("twoFactorCode", factor) })
                    proof = ""
                    factor = ""
                    session.post(SECRET_ROOT + "reveal-verification", body)
                    clearVerification()
                    action = RevealAction.Read
                }
                RevealAction.Read -> {
                    val data = session.post(SECRET_ROOT + reference + "/reveal", JSONObject())
                    val value = data.opt("value") as? String
                    hideAfter = data.optInt("hideAfterSeconds").coerceAtMost(30)
                    if (value == null || hideAfter <= 0) problem = "failed"
                    else if (!copying) shown = value
                    else {
                        val clip = ClipData.newPlainText(label, value)
                        clip.description.extras = PersistableBundle().apply {
                            putBoolean("android.content.extra.IS_SENSITIVE", true)
                        }
                        val manager = context.getSystemService(ClipboardManager::class.java)
                        if (manager == null) problem = "copyFailed"
                        else {
                            manager.setPrimaryClip(clip)
                            copied = true
                        }
                    }
                    action = null
                }
            }
        } catch (error: CancellationException) {
            throw error
        } catch (error: Exception) {
            action = null
            val failure = error as? PageFailure
            when (failure?.detail?.text("code")) {
                "SECRET_REVEAL_VERIFICATION_REQUIRED" -> {
                    shown = null
                    method = failure.details?.text("method")?.takeIf { it == "password" || it == "sso_code" }
                        ?: "unavailable"
                    if (method == "sso_code") action = RevealAction.Send
                }
                "SECRET_REVEAL_VERIFICATION_FAILED" -> problem = if (password) "wrongPassword" else "wrongCode"
                "SECRET_REVEAL_VERIFICATION_UNAVAILABLE" -> problem = "unavailable"
                "SECRET_REVEAL_RATE_LIMITED" -> problem = "rateLimited"
                "SECRET_REVEAL_DENIED", "SECRET_REVEAL_PERSON_ONLY", "SUPERVISED_MEMBER",
                "SECRET_NOT_FOUND", "SECRET_NOT_ACTIVE" -> {
                    shown = null
                    problem = "denied"
                }
                else -> problem = if (current == RevealAction.Read) "failed" else "verificationFailed"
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
        NessiePageMargin {
            NessieFormField(item.text("label")) {
                val secret = value
                if (failed) NessieNotice(words.text("failed"), tone = NessieTone.Danger)
                if (secret != null) {
                    NessieCodeBlock(secret)
                    NessieButton(words.text(if (copied) "copied" else "copy"), {
                        val clip = ClipData.newPlainText(item.text("label"), secret)
                        clip.description.extras = PersistableBundle().apply {
                            putBoolean("android.content.extra.IS_SENSITIVE", true)
                        }
                        context.getSystemService(ClipboardManager::class.java)?.let {
                            it.setPrimaryClip(clip)
                            copied = true
                        }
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
