package works.nessie.chat

import android.content.ClipData
import android.content.ClipboardManager
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext
import org.json.JSONObject
import works.nessie.ui.*

internal const val ADMIN_SUBSCRIPTION_PATH = "/api/v1/inference/model-subscriptions"

private fun adminPlanBody(provider: JSONObject, subscriptionId: String?): JSONObject {
    val body = JSONObject().put("provider", provider.text("key"))
    if (subscriptionId != null) body.put("subscriptionId", subscriptionId)
    return body
}

private fun adminPlanFailure(error: Exception, fallback: String): String =
    (error as? PageFailure)?.detail?.text("message").orEmpty().ifEmpty { fallback }

/** Links one AI plan: a pasted key, or the provider's device sign-in. */
@Composable
internal fun AdminPlanLink(
    session: AdminSession, provider: JSONObject, subscriptionId: String? = null, done: () -> Unit,
) {
    val terms = provider.text("termsNote")
    if (terms.isNotEmpty()) NessiePageMargin { NessieNotice(terms) }
    if (provider.text("authStrategy") == "oauth_device") {
        AdminPlanDeviceSignIn(session, provider, subscriptionId, done)
    } else {
        AdminPlanKey(session, provider, subscriptionId, done)
    }
}

/** The pasted-key half. The key is never kept beyond this sheet. */
@Composable
private fun AdminPlanKey(
    session: AdminSession, provider: JSONObject, subscriptionId: String?, done: () -> Unit,
) {
    val actions = rememberActions()
    var key by remember { mutableStateOf("") }
    var invalid by remember { mutableStateOf(false) }
    val failed = invalid || actions.error != null

    NessiePageMargin {
        NessieFormField(
            session.adminText("settingsConnections.subscription.keyLabel"),
            error = if (failed) session.adminText("settingsConnections.subscription.keyError") else null,
        ) {
            NessieTextField(
                key, { key = it }, session.adminText("settingsConnections.subscription.pasteKey"),
                isSecure = true, hasError = failed)
        }
    }
    AdminPersonalButtons {
        NessieButton(
            if (actions.busy != null) session.adminText("settingsConnections.subscription.checking")
            else session.adminText("settingsConnections.subscription.link"),
            {
                val trimmed = key.trim()
                invalid = trimmed.length < 8
                if (!invalid) {
                    actions.adminSave(session, reload = false) {
                        session.post(
                            ADMIN_SUBSCRIPTION_PATH,
                            adminPlanBody(provider, subscriptionId).put("apiKey", trimmed))
                        key = ""
                        done()
                    }
                }
            },
            variant = NessieButtonVariant.Primary, isLoading = actions.busy != null)
        NessieButton(session.adminText("settingsConnections.subscription.cancel"), done)
    }
}

private sealed interface AdminDevicePhase {
    data object Starting : AdminDevicePhase
    data class Failed(val message: String) : AdminDevicePhase
    data class Waiting(val code: String, val link: String) : AdminDevicePhase
    data class Confirm(val account: String) : AdminDevicePhase
}

/** The phase a poll settles on, or null while the provider has not answered. */
private fun adminSettled(session: AdminSession, result: JSONObject): AdminDevicePhase? =
    when (result.text("status")) {
        "awaiting_confirmation" ->
            AdminDevicePhase.Confirm(result.text("accountLabel").ifEmpty { result.text("accountId") })
        "denied" -> AdminDevicePhase.Failed(session.adminText("settingsConnections.device.denied"))
        "expired" -> AdminDevicePhase.Failed(session.adminText("settingsConnections.device.expired"))
        else -> null
    }

/** The device-code half: start, poll until the provider answers, then confirm whose account it is. */
@Composable
private fun AdminPlanDeviceSignIn(
    session: AdminSession, provider: JSONObject, subscriptionId: String?, done: () -> Unit,
) {
    val actions = rememberActions()
    var phase by remember { mutableStateOf<AdminDevicePhase>(AdminDevicePhase.Starting) }
    var token by remember { mutableStateOf<String?>(null) }
    var confirmed by remember { mutableStateOf(false) }

    // Leaving the sheet abandons the parked sign-in rather than leaving it waiting.
    LaunchedEffect(Unit) {
        var failure = session.adminText("settingsConnections.device.startFailed")
        try {
            val started = session.post(
                "$ADMIN_SUBSCRIPTION_PATH/device/start", adminPlanBody(provider, subscriptionId))
            val pending = started.text("stateToken")
            token = pending
            phase = AdminDevicePhase.Waiting(
                started.text("userCode"),
                started.text("verificationUriComplete").ifEmpty { started.text("verificationUri") })
            failure = session.adminText("settingsConnections.device.checkFailed")
            val interval = maxOf(started.optLong("intervalMs"), 2000L)
            var settled: AdminDevicePhase? = null
            while (settled == null) {
                delay(interval)
                settled = adminSettled(
                    session,
                    session.post(
                        "$ADMIN_SUBSCRIPTION_PATH/device/poll", JSONObject().put("stateToken", pending)))
            }
            phase = settled
            awaitCancellation()
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (error: Exception) {
            phase = AdminDevicePhase.Failed(adminPlanFailure(error, failure))
            awaitCancellation()
        } finally {
            val pending = token
            if (pending != null && !confirmed) {
                withContext(NonCancellable) {
                    try {
                        session.post(
                            "$ADMIN_SUBSCRIPTION_PATH/device/cancel", JSONObject().put("stateToken", pending))
                    } catch (cancelled: CancellationException) {
                        throw cancelled
                    } catch (_: Exception) {
                        // The parked sign-in expires on its own.
                    }
                }
            }
        }
    }

    val context = LocalContext.current
    var copied by remember { mutableStateOf(false) }
    when (val current = phase) {
        AdminDevicePhase.Starting -> {
            NessieSpinner()
            AdminPersonalHint(session.adminText("settingsConnections.device.starting"))
        }
        is AdminDevicePhase.Failed -> NessiePageMargin {
            NessieNotice(current.message, tone = NessieTone.Danger)
        }
        is AdminDevicePhase.Waiting -> {
            AdminPersonalHint(session.adminText("settingsConnections.device.instructions"))
            NessiePageMargin { NessieCodeBlock(current.code) }
            AdminPersonalButtons {
                NessieButton(
                    if (copied) session.adminText("settingsConnections.device.copied")
                    else session.adminText("settingsConnections.device.copyCode"),
                    {
                        context.getSystemService(ClipboardManager::class.java)
                            ?.setPrimaryClip(ClipData.newPlainText(current.code, current.code))
                        copied = true
                    },
                    icon = NessieIconName.Copy)
                NessieButton(
                    session.adminText("settingsConnections.device.openPage"),
                    { session.openExternal(current.link) },
                    icon = NessieIconName.ExternalLink, variant = NessieButtonVariant.Primary)
            }
            NessiePageMargin {
                NessieNotice(
                    session.adminText("settingsConnections.device.onlyStarted"), tone = NessieTone.Warning)
            }
        }
        is AdminDevicePhase.Confirm -> {
            NessieSection {
                NessieListRow(
                    session.adminText("settingsConnections.device.signedInAs", "account" to current.account),
                    subtitle = session.adminText("settingsConnections.device.confirmOnly"), titleLines = 3,
                    subtitleLines = 4)
            }
            AdminPersonalButtons {
                NessieButton(
                    if (actions.busy != null) session.adminText("settingsConnections.device.connecting")
                    else session.adminText("settingsConnections.device.yesConnect"),
                    {
                        val pending = token
                        if (pending != null) {
                            actions.submitRecovering("confirm", { error ->
                                adminPlanFailure(
                                    error, session.adminText("settingsConnections.device.completeFailed"))
                            }) {
                                session.post(
                                    "$ADMIN_SUBSCRIPTION_PATH/device/confirm",
                                    JSONObject().put("stateToken", pending))
                                confirmed = true
                                done()
                            }
                        }
                    },
                    variant = NessieButtonVariant.Primary, isLoading = actions.busy != null)
            }
            AdminPersonalProblem(actions.error)
        }
    }
    AdminPersonalButtons {
        NessieButton(
            if (phase is AdminDevicePhase.Failed) session.adminText("settingsConnections.device.close")
            else session.adminText("settingsConnections.send.cancel"),
            done)
    }
}
