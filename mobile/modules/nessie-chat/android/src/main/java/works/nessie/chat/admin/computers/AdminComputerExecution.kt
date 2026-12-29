package works.nessie.chat

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import java.util.Date
import java.util.UUID
import org.json.JSONObject
import works.nessie.ui.*

private const val EXECUTION = "/api/v1/executors/t3/execution"

private data class AdminComputerExecutionData(
    val computer: JSONObject,
    val offers: List<JSONObject>,
    val enrollments: List<JSONObject>,
)

/** The permission that lets a computer's protected service run T3 tasks. A person approves it, never a tool. */
@Composable
internal fun AdminComputerExecutionKeys(session: AdminSession, computerId: String, enrollmentId: String) {
    val actions = rememberActions()
    var selected by remember {
        val hex = enrollmentId.length == 64 && enrollmentId.all { it in "0123456789abcdefABCDEF" }
        mutableStateOf(if (hex) enrollmentId else "")
    }
    var challenge by remember { mutableStateOf(AdminComputerChallenge()) }
    var revoking by remember { mutableStateOf(false) }
    val requests = remember { mutableMapOf<String, String>() }
    fun leave(next: String) {
        challenge = AdminComputerChallenge()
        revoking = false
        selected = next
    }
    actions.error?.let { NessiePageMargin { NessieNotice(it, tone = NessieTone.Danger) } }
    AdminComputerLoad(
        session, key = actions.version, every = 5_000,
        failure = session.adminText("executors.executionIssuer.unavailable"),
        load = { session.readExecution(computerId) },
    ) { data ->
        val enrollment = data.enrollments.firstOrNull { it.text("enrollmentId") == selected }
        if (enrollment == null) {
            AdminComputerNote(session.adminText("executors.executionIssuer.explanation"))
            AdminComputerExecutionList(session, data, actions, { offerId ->
                val requestId = requests.getOrPut(offerId) { UUID.randomUUID().toString() }
                actions.computerWrite(offerId, session.adminText("executors.retainedImport.requestFailed")) {
                    val reply = session.post(
                        "$EXECUTION/issuer-enrollments",
                        JSONObject().put("offerId", offerId).put("requestId", requestId),
                    )
                    selected = reply.text("enrollmentId")
                }
            }, ::leave)
            return@AdminComputerLoad
        }
        val state = executionStatus(enrollment)
        val request = state == "pending-local" || state == "pending-human"
        val id = enrollment.text("enrollmentId")
        AdminComputerExecutionReview(session, data.computer, enrollment, state, request)
        if (state == "pending-human") {
            val keyId = enrollment.obj("descriptor").text("keyId")
            AdminComputerExecutionApproval(session, id, keyId, challenge, actions) { challenge = it }
        }
        if (state in listOf("pending-local", "pending-human", "active")) {
            if (revoking) NessiePageMargin {
                NessieNotice(
                    session.adminText("executors.executionIssuer.revokeExplanation"), tone = NessieTone.Warning,
                )
            }
            AdminComputerButton(
                if (revoking) session.adminText("executors.executionIssuer.confirmRevoke")
                else session.adminText("executors.executionIssuer.revoke"),
                NessieButtonVariant.Secondary, destructive = true, busy = actions.busy == "revoke",
            ) {
                // The first tap asks; the second revokes.
                val confirmed = revoking
                revoking = true
                if (confirmed) actions.computerWrite(
                    "revoke", session.adminText("executors.retainedImport.requestFailed"),
                ) {
                    session.delete("$EXECUTION/issuer-enrollments/${segment(id)}")
                    revoking = false
                }
            }
        }
        val cancelling = request || (revoking && state == "active")
        val dismiss = session.adminText(if (cancelling) "common.cancel" else "common.close")
        AdminComputerButton(dismiss, NessieButtonVariant.Plain) { leave("") }
    }
}

private suspend fun AdminSession.readExecution(computerId: String): AdminComputerExecutionData {
    val query = "?executorId=" + adminQuery(computerId)
    val computer = get(adminComputerPath(computerId))
    val offers = computerRows("$EXECUTION/issuer-offers$query")
    val enrollments = computerRows("$EXECUTION/issuer-enrollments$query")
    return AdminComputerExecutionData(
        computer = computer,
        offers = offers.filter { it.obj("descriptor").text("executorId") == computerId },
        enrollments = enrollments.filter { it.obj("descriptor").text("executorId") == computerId },
    )
}

private fun executionStatus(enrollment: JSONObject): String {
    val status = enrollment.text("status")
    if (status == "revoked") return "revoked"
    val now = System.currentTimeMillis()
    val expires = parseTime(enrollment.text("expiresAt"))
    if (expires != null && expires.time <= now) return "expired"
    val challenge = enrollment.obj("challenge")
    if (status != "active" && challenge.has("expiresAtMs") && challenge.optLong("expiresAtMs") <= now) {
        return "expired"
    }
    return status
}

private fun AdminSession.expiryLabel(state: String): String =
    adminText(if (state == "active") "executors.retainedImport.expires" else "executors.executionIssuer.originalExpiry")

@Composable
private fun AdminComputerExecutionList(
    session: AdminSession,
    data: AdminComputerExecutionData,
    actions: PageActions,
    request: (String) -> Unit,
    open: (String) -> Unit,
) {
    if (data.offers.isEmpty()) AdminComputerNote(session.adminText("executors.executionIssuer.empty"))
    data.offers.forEach { offer ->
        val id = offer.text("offerId")
        key(id) {
            NessieSection {
                NessieListRow(
                    session.adminText("executors.executionIssuer.candidate"),
                    subtitle = session.computerDate(offer.text("expiresAt")), subtitleLines = 3,
                )
                AdminComputerDescriptor(session, offer.obj("descriptor"))
            }
            AdminComputerButton(
                session.adminText("executors.executionIssuer.request"), busy = actions.busy == id,
            ) { request(id) }
        }
    }
    NessieSection(title = session.adminText("executors.executionIssuer.permissions")) {
        if (data.enrollments.isEmpty()) {
            NessieListRow(session.adminText("executors.executionIssuer.noPermissions"), titleLines = 6)
        }
        data.enrollments.forEach { enrollment ->
            val id = enrollment.text("enrollmentId")
            key(id) {
                val state = executionStatus(enrollment)
                val expiry = session.computerDate(enrollment.text("expiresAt"))
                NessieListRow(
                    session.adminText("executors.executionIssuer.status.$state"),
                    subtitle = "${session.expiryLabel(state)}\n$expiry",
                    accessory = NessieRowAccessory.Chevron, titleLines = 8, subtitleLines = 4, onClick = { open(id) },
                )
            }
        }
    }
}

@Composable
private fun AdminComputerDescriptor(session: AdminSession, descriptor: JSONObject) {
    val custody = descriptor.obj("custody")
    NessieValueRow(
        session.adminText("executors.executionIssuer.origin"), descriptor.text("pairedOrigin"),
        isMonospaced = true,
    )
    NessieValueRow(
        session.adminText("executors.executionIssuer.release"), custody.text("releaseDigest"),
        isMonospaced = true,
    )
    NessieValueRow(
        session.adminText("executors.executionIssuer.service"), custody.text("serviceImageDigest"),
        isMonospaced = true,
    )
    NessieValueRow(
        session.adminText("executors.retainedImport.fingerprint"), descriptor.text("keyId"), isMonospaced = true,
    )
}

@Composable
private fun AdminComputerExecutionReview(
    session: AdminSession,
    computer: JSONObject,
    enrollment: JSONObject,
    state: String,
    request: Boolean,
) {
    NessiePageHeader(
        session.adminText(if (request) "executors.executionIssuer.title" else "executors.executionIssuer.statusTitle"),
        subtitle = session.adminText("executors.executionIssuer.status.${state}"),
    )
    AdminComputerNote(
        session.adminText(if (request) "executors.executionIssuer.explanation" else "executors.executionIssuer.scope"),
    )
    NessieSection {
        NessieValueRow(session.adminText("executors.retainedImport.computer"), computer.text("label"))
        NessieValueRow(session.adminText("executors.retainedImport.team"), session.viewer.teamName)
        val deadline = enrollment.obj("challenge").opt("expiresAtMs") as? Number
        if (enrollment.text("status") in listOf("pending-local", "pending-human") && deadline != null) {
            NessieValueRow(
                session.adminText("executors.executionIssuer.approvalDeadline"),
                session.computerDate(wireTime(Date(deadline.toLong()))),
            )
        }
        NessieValueRow(
            session.expiryLabel(state),
            session.computerDate(enrollment.text("expiresAt")),
        )
        NessieValueRow(
            session.adminText("executors.retainedImport.enrollmentId"), enrollment.text("enrollmentId"),
            isMonospaced = true,
        )
        AdminComputerDescriptor(session, enrollment.obj("descriptor"))
    }
    if (state == "pending-local") {
        NessiePageMargin {
            NessieNotice(
                session.adminText(
                    "executors.executionIssuer.localStep", "computer" to computer.text("label"),
                ),
            )
        }
    }
}

@Composable
private fun AdminComputerExecutionApproval(
    session: AdminSession,
    id: String,
    keyId: String,
    challenge: AdminComputerChallenge,
    actions: PageActions,
    change: (AdminComputerChallenge) -> Unit,
) {
    val path = "$EXECUTION/issuer-enrollments/${segment(id)}"
    fun send() {
        actions.computerWrite("send", session.adminText("executors.review.resendFailed")) {
            change(AdminComputerChallenge.from(session.post("$path/verification")))
        }
    }
    if (challenge.started && !challenge.expired) {
        AdminComputerCodeFields(session, challenge, change) { send() }
        AdminComputerButton(
            session.adminText("executors.executionIssuer.approve"), busy = actions.busy == "approve",
        ) {
            val failure = session.adminText("executors.retainedImport.verificationFailed")
            actions.computerWrite("approve", failure) {
                check(challenge.complete)
                session.post(
                    "$path/approve",
                    JSONObject().put("keyId", keyId).put("ssoVerification", challenge.verification()),
                )
                change(AdminComputerChallenge())
            }
        }
        return
    }
    if (challenge.started) {
        NessiePageMargin {
            NessieNotice(session.adminText("executors.retainedImport.codeExpired"), tone = NessieTone.Warning)
        }
    }
    AdminComputerNote(session.adminText("executors.review.verifyDescription"))
    AdminComputerButton(session.adminText("executors.review.sendCode"), busy = actions.busy == "send") { send() }
}
