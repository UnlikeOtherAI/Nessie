package works.nessie.chat

import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.MutableState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import kotlinx.coroutines.CancellationException
import works.nessie.ui.*

/**
 * Makes a webhook's one-time key inside its own sheet. The value lives only while this is on screen: it is never kept
 * in a model, a draft or a log.
 */
@Composable
internal fun AutoWebhookSecret(
    session: AdminSession, trigger: String, issue: String, busy: MutableState<Boolean>, close: () -> Unit,
) {
    val visibility = visibleReadKey()
    if (visibility != null && pageCanAcknowledge()) {
        key(session.page.route.owner, visibility, trigger) { SecretValue(session, trigger, issue, busy) }
    }
    NessiePageMargin {
        NessieButton(session.adminText("common.close"), close, fullWidth = true, enabled = !busy.value,
            variant = NessieButtonVariant.Secondary)
    }
}

@Composable
private fun SecretValue(session: AdminSession, trigger: String, issue: String, busy: MutableState<Boolean>) {
    val context = LocalContext.current
    var requested by remember { mutableStateOf(false) }
    var failed by remember { mutableStateOf(false) }
    var copied by remember { mutableStateOf(false) }
    var value by remember { mutableStateOf<String?>(null) }
    SecretOnScreen(value != null)
    NessiePageMargin {
        NessieFormField(session.adminText("triggers.facts.secret")) {
            val secret = value
            if (failed) NessieNotice(session.adminText("triggers.facts.secretFailed"), tone = NessieTone.Danger)
            if (secret != null) {
                NessieCodeBlock(secret)
                NessieButton(
                    if (copied) session.adminText("common.copied") else session.adminText("common.copy"),
                    { copied = SecretClipboard.copy(context, secret, SecretClipboard.CARRY_SECONDS) },
                    variant = NessieButtonVariant.Secondary)
            } else {
                NessieButton(issue, {
                    busy.value = true
                    failed = false
                    requested = true
                }, enabled = !busy.value)
            }
        }
    }
    DisposableEffect(Unit) { onDispose { busy.value = false } }
    LaunchedEffect(requested) {
        if (!requested) return@LaunchedEffect
        try {
            val path = "/api/v1/workflows/triggers/" + segment(trigger) + "/webhook-secret"
            value = Auto.filled(session.autoSend("POST", path, autoObject())["secret"].text)
            failed = value == null
        } catch (stopped: CancellationException) {
            throw stopped
        } catch (_: Exception) {
            failed = true
        } finally {
            requested = false
            busy.value = false
        }
    }
}
