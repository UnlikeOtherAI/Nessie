package works.nessie.chat

import android.content.ClipData
import android.content.ClipboardManager
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import org.json.JSONObject
import works.nessie.ui.*

/** Linking a plan with a key from the provider's console. */
@Composable
internal fun AiPlanKeyForm(
    session: AdminSession, provider: JSONObject, subscriptionId: String, onClose: () -> Unit,
) {
    var secret by remember { mutableStateOf("") }
    var invalid by remember { mutableStateOf(false) }
    val write = rememberAppsWrite(session)
    NessiePageMargin { NessieNotice(provider.text("termsNote")) }
    NessiePageMargin {
        NessieFormField(
            session.adminText("settingsConnections.subscription.keyLabel"),
            error = if (invalid || write.failure != null) {
                session.adminText("settingsConnections.subscription.keyError")
            } else {
                null
            },
        ) {
            NessieTextField(
                secret, { secret = it },
                placeholder = session.adminText("settingsConnections.subscription.pasteKey"), isSecure = true,
                hasError = invalid, keyboardOptions = appsSecretKeyboard,
            )
        }
    }
    AppsAction(
        if (write.busy) session.adminText("settingsConnections.subscription.checking")
        else session.adminText("settingsConnections.subscription.link"),
        variant = NessieButtonVariant.Primary, disabled = write.busy,
    ) {
        val typed = secret.trim()
        invalid = typed.length < 8
        if (!invalid) {
            write.run(session.adminText("settingsConnections.subscription.keyError")) {
                session.post(
                    "/api/v1/inference/model-subscriptions",
                    appsBody(
                        "apiKey" to typed, "provider" to provider.text("key"),
                        "subscriptionId" to subscriptionId,
                    ),
                )
                secret = ""
                onClose()
            }
        }
    }
    AppsAction(
        session.adminText("settingsConnections.subscription.cancel"), disabled = write.busy, onClick = onClose,
    )
}

private sealed interface AiPlanPhase {
    data object Starting : AiPlanPhase
    data object Waiting : AiPlanPhase
    data class Confirm(val account: String) : AiPlanPhase
    data class Failed(val message: String) : AiPlanPhase
}

private const val AI_PLAN_DEVICE = "/api/v1/inference/model-subscriptions/device"

/** Linking a plan by entering a code at the provider, then confirming the account that answered. */
@Composable
internal fun AiPlanDeviceSignIn(
    session: AdminSession, provider: JSONObject, subscriptionId: String, onClose: () -> Unit,
) {
    var phase by remember { mutableStateOf<AiPlanPhase>(AiPlanPhase.Starting) }
    var start by remember { mutableStateOf(JSONObject()) }
    var confirmed by remember { mutableStateOf(false) }
    val write = rememberAppsWrite(session)

    LaunchedEffect(Unit) {
        try {
            start = session.post(
                "$AI_PLAN_DEVICE/start",
                appsBody("provider" to provider.text("key"), "subscriptionId" to subscriptionId),
            )
        } catch (error: CancellationException) {
            throw error
        } catch (error: Exception) {
            phase = AiPlanPhase.Failed(
                session.appsError(error, session.adminText("settingsConnections.device.startFailed")),
            )
            return@LaunchedEffect
        }
        phase = AiPlanPhase.Waiting
        phase = aiPlanPoll(session, start)
    }
    // A sign-in left unfinished is abandoned, so its code cannot be used later.
    DisposableEffect(Unit) {
        onDispose {
            val token = start.text("stateToken")
            if (!confirmed && token.isNotEmpty()) aiPlanAbandon(session, token)
        }
    }

    NessiePageMargin { NessieNotice(provider.text("termsNote")) }
    when (val current = phase) {
        AiPlanPhase.Starting ->
            NessieSpinner(label = session.adminText("settingsConnections.device.starting"))
        AiPlanPhase.Waiting -> AiPlanCode(session, start)
        is AiPlanPhase.Confirm -> {
            NessieSection {
                NessieListRow(
                    session.adminText("settingsConnections.device.signedInAs", "account" to current.account),
                    subtitle = session.adminText("settingsConnections.device.confirmOnly"), titleLines = 3,
                    subtitleLines = 6,
                )
            }
            AppsAction(
                if (write.busy) session.adminText("settingsConnections.device.connecting")
                else session.adminText("settingsConnections.device.yesConnect"),
                variant = NessieButtonVariant.Primary, disabled = write.busy,
            ) {
                write.run(session.adminText("settingsConnections.device.completeFailed")) {
                    session.post("$AI_PLAN_DEVICE/confirm", appsBody("stateToken" to start.text("stateToken")))
                    confirmed = true
                    onClose()
                }
            }
        }
        is AiPlanPhase.Failed -> NessiePageMargin { NessieNotice(current.message, tone = NessieTone.Danger) }
    }
    AppsFailure(write.failure)
    AppsAction(
        if (phase is AiPlanPhase.Failed) session.adminText("settingsConnections.device.close")
        else session.adminText("settingsConnections.send.cancel"),
        disabled = write.busy, onClick = onClose,
    )
}

/** Asks until the provider answers: an account to confirm, or why there is none. */
private suspend fun aiPlanPoll(session: AdminSession, start: JSONObject): AiPlanPhase {
    var interval = maxOf(start.optLong("intervalMs"), 1000L)
    while (true) {
        delay(interval)
        try {
            val answer = session.post(
                "$AI_PLAN_DEVICE/poll", appsBody("stateToken" to start.text("stateToken")),
            )
            when (answer.text("status")) {
                "awaiting_confirmation" -> return AiPlanPhase.Confirm(
                    answer.appsText("accountLabel") ?: answer.text("accountId"),
                )
                "denied" -> return AiPlanPhase.Failed(session.adminText("settingsConnections.device.denied"))
                "expired" -> return AiPlanPhase.Failed(session.adminText("settingsConnections.device.expired"))
                else -> interval = maxOf(answer.optLong("intervalMs"), 1000L)
            }
        } catch (error: CancellationException) {
            throw error
        } catch (error: Exception) {
            return AiPlanPhase.Failed(
                session.appsError(error, session.adminText("settingsConnections.device.checkFailed")),
            )
        }
    }
}

/** Sent outside the sheet's own scope, which is gone by the time it is closed. */
private fun aiPlanAbandon(session: AdminSession, token: String) {
    CoroutineScope(Dispatchers.Main).launch {
        try {
            session.post("$AI_PLAN_DEVICE/cancel", appsBody("stateToken" to token))
        } catch (error: CancellationException) {
            throw error
        } catch (_: Exception) {
            // The code expires on its own; there is no screen left to say anything on.
        }
    }
}

@Composable
private fun AiPlanCode(session: AdminSession, start: JSONObject) {
    var copied by remember { mutableStateOf(false) }
    val context = LocalContext.current
    val code = start.text("userCode")
    AppsProse(session.adminText("settingsConnections.device.instructions"), muted = false)
    NessiePageMargin { NessieCodeBlock(code) }
    AppsAction(
        if (copied) session.adminText("settingsConnections.device.copied")
        else session.adminText("settingsConnections.device.copyCode"),
    ) {
        context.getSystemService(ClipboardManager::class.java)
            ?.setPrimaryClip(ClipData.newPlainText("", code))
        copied = true
    }
    AppsAction(
        session.adminText("settingsConnections.device.openPage"), variant = NessieButtonVariant.Primary,
    ) {
        session.openExternal(start.appsText("verificationUriComplete") ?: start.text("verificationUri"))
    }
    NessiePageMargin {
        NessieNotice(session.adminText("settingsConnections.device.onlyStarted"), tone = NessieTone.Warning)
    }
}
