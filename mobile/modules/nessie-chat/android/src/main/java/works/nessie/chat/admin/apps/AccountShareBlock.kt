package works.nessie.chat

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import org.json.JSONObject
import works.nessie.ui.*

/**
 * Turning a private mailbox into a team channel, after its owner reviews what the team will read.
 * [kind] is `gmail` or `mailbox`. [onPermissions] opens the account's permissions when Google needs one it
 * does not yet hold.
 */
@Composable
internal fun AccountShareBlock(session: AdminSession, sourceId: String, kind: String, onPermissions: () -> Unit) {
    var shares by remember { mutableStateOf(JSONObject()) }
    var open by remember { mutableStateOf(false) }
    var opened by remember { mutableStateOf(false) }
    var turn by remember { mutableIntStateOf(0) }
    val team = shares.text("teamName")

    LaunchedEffect(turn) {
        try {
            val answer = session.get("/api/v1/comms/mailbox-shares")
            shares = answer
            if (!opened && session.query["reviewChannel"] == "team" && answer.text("teamName").isNotEmpty()) {
                opened = true
                open = true
            }
        } catch (error: CancellationException) {
            throw error
        } catch (_: Exception) {
            // Sharing is an offer beside the account: without the answer there is nothing to offer.
        }
    }

    if (team.isNotEmpty() && shares.optBoolean("canApprove")) {
        AppsAction(session.adminText("settingsConnections.mailShare.start", "team" to team)) { open = true }
    }
    NessieSheet(
        session.adminText("settingsConnections.mailShare.start", "team" to team), open, { open = false },
        size = NessieSheetSize.Large,
    ) {
        AccountShareReview(
            session, sourceId, kind, team, shares.rows("requests"), onReload = { turn++ },
            onPermissions = onPermissions, onClose = { open = false },
        )
    }
}

private fun shareSegment(kind: String): String = if (kind == "gmail") "google" else "mailbox"

@Composable
private fun AccountShareReview(
    session: AdminSession, sourceId: String, kind: String, team: String, requests: List<JSONObject>,
    onReload: () -> Unit, onPermissions: () -> Unit, onClose: () -> Unit,
) {
    var review by remember { mutableStateOf<JSONObject?>(null) }
    var password by remember { mutableStateOf("") }
    var failure by remember { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf(false) }
    var turn by remember { mutableIntStateOf(0) }
    val work = rememberCoroutineScope()
    val pending = requests.firstOrNull {
        it.optBoolean("own") && it.text("sourceKind") == kind && it.text("sourceId") == sourceId
    }

    LaunchedEffect(turn) {
        try {
            review = session.get(
                "/api/v1/comms/mailbox-shares/${shareSegment(kind)}/${segment(sourceId)}",
            )
        } catch (error: CancellationException) {
            throw error
        } catch (_: Exception) {
            failure = session.adminText("settingsConnections.mailShare.failed")
        }
    }

    fun showChannel(endpointId: String) {
        onClose()
        session.open("/comms/accounts/${segment(endpointId)}")
    }

    suspend fun confirm(shown: JSONObject) {
        val endpoint = shown.text("endpointId")
        if (endpoint.isNotEmpty()) {
            showChannel(endpoint)
            return
        }
        if (kind == "gmail" && !shown.optBoolean("canShare")) {
            val consent = shown.appsStrings("consent")
            if (consent.isEmpty()) {
                onClose()
                onPermissions()
                return
            }
            val answer = session.post(
                "/api/v1/comms/connections/google/start",
                appsBody(
                    "connectionId" to sourceId, "loginHint" to shown.text("address"),
                    "capabilities" to appsArray(consent),
                ),
            )
            session.openExternal(answer.text("authorizeUrl"))
            return
        }
        if (kind == "mailbox" && pending == null) {
            session.post(
                "/api/v1/comms/mailbox-shares",
                appsBody(
                    "id" to sourceId, "kind" to kind, "password" to password,
                    "shareExistingAndFutureMail" to true,
                ),
            )
            password = ""
            onReload()
            return
        }
        if (pending != null && !pending.optBoolean("verified")) {
            session.post("/api/v1/comms/mailbox-shares/${segment(pending.id)}/verify")
            onReload()
            turn++
            return
        }
        val answer = if (kind == "gmail") {
            session.post(
                "/api/v1/comms/mailbox-shares/google/${segment(sourceId)}",
                appsBody(
                    "teamId" to shown.text("teamId"), "address" to shown.text("address"),
                    "revision" to shown.optInt("revision"), "shareExistingAndFutureMail" to true,
                ),
            )
        } else {
            session.post("/api/v1/comms/mailbox-shares/${segment(pending?.id.orEmpty())}/approve")
        }
        showChannel(answer.text("endpointId"))
    }

    fun perform(action: suspend () -> Unit) {
        busy = true
        failure = null
        work.launch {
            try {
                action()
            } catch (error: CancellationException) {
                throw error
            } catch (error: Exception) {
                failure = shareRefusal(session, error)
            } finally {
                busy = false
            }
        }
    }

    AppsStack {
        val shown = review
        val needsPassword = shown != null && shown.text("endpointId").isEmpty() && kind == "mailbox" &&
            pending == null
        if (shown != null) {
            AccountShareExplanation(session, shown, kind, team, pending)
            if (needsPassword) {
                NessiePageMargin {
                    NessieFormField(session.adminText("settingsConnections.mailShare.password")) {
                        NessieTextField(
                            password, { password = it }, placeholder = "", isSecure = true,
                            keyboardOptions = appsSecretKeyboard,
                        )
                    }
                }
            }
        } else if (failure == null) {
            NessieSpinner(label = session.adminText("settingsConnections.page.accountListLoading"))
        }
        AppsFailure(failure)
        if (shown != null) {
            AppsAction(
                shareActionTitle(session, shown, kind, team, pending, needsPassword),
                variant = NessieButtonVariant.Primary,
                disabled = busy || (needsPassword && password.isEmpty()), loading = busy,
            ) { perform { confirm(shown) } }
        }
        AppsAction(session.adminText("settingsConnections.mailboxTransfer.cancel"), disabled = busy) {
            if (pending == null) {
                onClose()
            } else {
                perform {
                    session.post("/api/v1/comms/mailbox-shares/${segment(pending.id)}/cancel")
                    onReload()
                    onClose()
                }
            }
        }
    }
}

@Composable
private fun AccountShareExplanation(
    session: AdminSession, review: JSONObject, kind: String, team: String, pending: JSONObject?,
) {
    val address = review.text("address")
    if (review.text("endpointId").isNotEmpty()) {
        AppsProse(
            session.adminText(
                "settingsConnections.mailShare.alreadyShared", "address" to address, "team" to team,
            ),
            muted = false,
        )
        return
    }
    AppsProse(
        session.adminText("settingsConnections.mailShare.audience", "address" to address, "team" to team),
        muted = false,
    )
    NessiePageMargin {
        NessieNotice(
            session.adminText("settingsConnections.mailShare.retention") + " " +
                session.adminText("settingsConnections.mailShare.oneWay"),
            tone = NessieTone.Warning,
        )
    }
    if (kind == "gmail") AppsProse(session.adminText("settingsConnections.mailShare.googleScope"))
    if (pending != null && !pending.optBoolean("verified")) {
        NessiePageMargin {
            NessieNotice(session.adminText("settingsConnections.mailShare.sent", "address" to address))
        }
    }
}

private fun shareActionTitle(
    session: AdminSession, review: JSONObject, kind: String, team: String, pending: JSONObject?,
    needsPassword: Boolean,
): String = when {
    review.text("endpointId").isNotEmpty() -> session.adminText("settingsConnections.mailShare.openChannel")
    kind == "gmail" && !review.optBoolean("canShare") ->
        if (review.appsStrings("consent").isEmpty()) {
            session.adminText("settingsConnections.mailShare.permissions")
        } else {
            session.adminText("settingsConnections.mailShare.googleConsent")
        }
    needsPassword -> session.adminText("settingsConnections.mailShare.verifyStart")
    pending != null && !pending.optBoolean("verified") ->
        session.adminText("settingsConnections.mailShare.check")
    else -> session.adminText("settingsConnections.mailShare.enable", "team" to team)
}

private fun shareRefusal(session: AdminSession, error: Throwable): String = when (error.appsCode) {
    "MESSAGE_NOT_RECEIVED" -> session.adminText("settingsConnections.mailShare.delivery")
    "ADDRESS_IN_USE" -> session.adminText("settingsConnections.mailShare.existing")
    "CHALLENGE_UNAVAILABLE" -> session.adminText("settingsConnections.mailShare.unavailable")
    "SEND_IN_PROGRESS" -> session.adminText("settingsConnections.mailShare.sendInProgress")
    "SIGN_IN_FAILED" -> session.adminText("settingsConnections.mailShare.loginFailed")
    "SHARE_EXPIRED" -> session.adminText("settingsConnections.mailShare.expired")
    "TEAM_MEMBERSHIP_REQUIRED" -> session.adminText("settingsConnections.mailShare.membershipRequired")
    else -> session.adminText("settingsConnections.mailShare.failed")
}
