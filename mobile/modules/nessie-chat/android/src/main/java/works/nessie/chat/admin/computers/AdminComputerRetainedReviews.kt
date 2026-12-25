package works.nessie.chat

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import java.text.DateFormat
import java.util.Date
import org.json.JSONObject
import works.nessie.ui.*

private fun AdminSession.retainedSource(value: JSONObject): String =
    value.text("environmentId").ifEmpty { adminText("executors.retainedImport.sourceFallback") }

private fun JSONObject.millis(name: String): Long? = (opt(name) as? Number)?.toLong()

/** The sources the computer offers and the permissions already asked for. */
@Composable
internal fun AdminComputerRetainedList(
    session: AdminSession,
    offers: List<JSONObject>,
    enrollments: List<JSONObject>,
    grants: List<JSONObject>,
    writes: AdminComputerRetainedWrites,
    show: (AdminComputerRetainedOpen) -> Unit,
) {
    if (offers.isEmpty() && enrollments.isEmpty()) {
        NessieEmptyState(session.adminText("executors.retainedImport.empty"))
    }
    offers.forEach { offer ->
        val id = offer.text("offerId")
        key(id) {
            NessieSection {
                NessieListRow(session.retainedSource(offer), titleLines = 4)
                NessieValueRow(
                    session.adminText("executors.retainedImport.fingerprint"), offer.text("keyId"),
                    isMonospaced = true,
                )
            }
            AdminComputerButton(
                session.adminText("executors.retainedImport.prepare"), busy = writes.actions.busy == id,
            ) {
                val request = writes.requestId(id)
                writes.write(id) {
                    val reply = session.post(
                        "$ADMIN_RETAINED/issuer-enrollments",
                        JSONObject().put("offerId", id).put("requestId", request),
                    )
                    show(AdminComputerRetainedOpen(reply.text("enrollmentId")))
                }
            }
        }
    }
    NessieSection(title = session.adminText("executors.retainedImport.title")) {
        if (enrollments.isEmpty()) {
            NessieListRow(session.adminText("executors.retainedImport.noPermissions"), titleLines = 6)
        }
        enrollments.forEach { issuer ->
            val id = issuer.text("enrollmentId")
            key(id) {
                NessieListRow(
                    session.retainedSource(issuer.obj("challenge")),
                    subtitle = session.adminText("executors.retainedImport.status.${issuer.text("status")}"),
                    accessory = NessieRowAccessory.Chevron, titleLines = 4, subtitleLines = 8,
                    onClick = { show(AdminComputerRetainedOpen(id)) },
                )
            }
        }
        grants.forEach { grant ->
            val id = grant.text("grantId")
            key(id) {
                NessieListRow(
                    session.retainedSource(grant.obj("challenge")),
                    subtitle = session.adminText(
                        "executors.retainedImport.importStatus.${grant.text("status")}",
                    ),
                    accessory = NessieRowAccessory.Chevron, titleLines = 4, subtitleLines = 8,
                    onClick = { show(AdminComputerRetainedOpen(id, true)) },
                )
            }
        }
    }
    AdminComputerButton(session.adminText("executors.retainedImport.refresh"), NessieButtonVariant.Plain) {
        writes.actions.refresh()
    }
}

/** The facts a person checks before they approve: what source, for whom and until when. */
@Composable
private fun AdminComputerRetainedFacts(session: AdminSession, challenge: JSONObject, expires: Long?) {
    val expiry = expires?.let {
        DateFormat.getDateTimeInstance(DateFormat.MEDIUM, DateFormat.SHORT, session.page.copy.locale)
            .format(Date(it))
    }
    val recipient = challenge.obj("recipient")
    NessieSection {
        AdminComputerIdentity(
            session.adminText("executors.retainedImport.environmentId"), challenge.text("environmentId"),
        )
        AdminComputerIdentity(
            session.adminText("executors.retainedImport.sourceRoot"), challenge.text("physicalRootKey"),
        )
        AdminComputerIdentity(
            session.adminText("executors.retainedImport.admittedRoot"), challenge.text("admittedRootKey"),
        )
        AdminComputerIdentity(
            session.adminText("executors.retainedImport.databaseIdentity"), challenge.text("databaseIdentity"),
        )
        AdminComputerIdentity(
            session.adminText("executors.retainedImport.environmentIdentity"),
            challenge.text("environmentIdentity"),
        )
        NessieValueRow(
            session.adminText("executors.retainedImport.recipient"),
            session.adminText("executors.retainedImport.currentRecipient"),
        )
        AdminComputerIdentity(
            session.adminText("executors.retainedImport.recipientSubject"), recipient.text("subject"),
        )
        NessieValueRow(
            session.adminText("executors.retainedImport.team"),
            session.adminText("executors.retainedImport.currentTeam"),
        )
        AdminComputerIdentity(session.adminText("executors.retainedImport.teamId"), recipient.text("teamId"))
        NessieValueRow(
            session.adminText("executors.retainedImport.expires"),
            expiry ?: session.adminText("executors.retainedImport.expiryUnavailable"),
        )
    }
}

@Composable
private fun AdminComputerIdentity(label: String, value: String) {
    NessieValueRow(label, value, isMonospaced = true)
}

@Composable
internal fun AdminComputerIssuerReview(
    session: AdminSession,
    computer: String,
    issuer: JSONObject,
    writes: AdminComputerRetainedWrites,
    show: (AdminComputerRetainedOpen) -> Unit,
    close: () -> Unit,
) {
    val id = issuer.text("enrollmentId")
    val status = issuer.text("status")
    val terms = issuer.obj("challenge")
    val expires = terms.millis("expiresAtMs")
    if (status == "active") {
        NessiePageHeader(
            session.adminText("executors.retainedImport.review.import"),
            subtitle = session.adminText("executors.retainedImport.explain.import"),
        )
    } else {
        NessiePageHeader(
            session.adminText("executors.retainedImport.review.issuer"),
            subtitle = session.adminText("executors.retainedImport.explain.issuer"),
        )
    }
    NessiePageMargin { NessieNotice(session.adminText("executors.retainedImport.status.${status}")) }
    AdminComputerRetainedFacts(session, terms, expires)
    NessieSection {
        AdminComputerIdentity(session.adminText("executors.retainedImport.enrollmentId"), id)
        AdminComputerIdentity(session.adminText("executors.retainedImport.fingerprint"), terms.text("keyId"))
    }
    if (status == "pending-local") {
        NessiePageMargin {
            NessieNotice(
                session.adminText("executors.retainedImport.localConfirmation", "computer" to computer),
            )
        }
    }
    if (status == "pending-human") AdminComputerIssuerApproval(session, id, terms.text("keyId"), writes)
    if (status == "active") {
        NessiePageMargin {
            NessieNotice(session.adminText("executors.retainedImport.baseline"), tone = NessieTone.Warning)
        }
        NessieSection {
            NessieValueRow(
                session.adminText("executors.retainedImport.scope"),
                session.adminText("executors.retainedImport.wholeSource"),
            )
        }
        val unavailable = session.adminText("executors.retainedImport.importUnavailable")
        AdminComputerButton(
            session.adminText("executors.retainedImport.action.import"), busy = writes.actions.busy == "import",
        ) {
            if (expires == null) writes.run("import", unavailable) { error(unavailable) }
            else {
                val request = writes.requestId("import:$id")
                writes.write("import") {
                    val body = JSONObject().put("requestId", request).put("issuerEnrollmentId", id)
                        .put("selection", JSONObject().put("kind", "whole_source"))
                        .put("acceptedBaseline", "not_attested_by_original_source")
                        .put("grantExpiresAtMs", expires)
                    val reply = session.post("$ADMIN_RETAINED/challenges", body)
                    show(AdminComputerRetainedOpen(reply.text("challengeId"), true))
                }
            }
        }
    }
    if (status in listOf("pending-local", "pending-human", "active")) {
        AdminComputerButton(
            session.adminText("executors.retainedImport.action.revoke"), NessieButtonVariant.Secondary,
            destructive = true, busy = writes.actions.busy == "revoke",
        ) { writes.revoke("/issuer-enrollments/${segment(id)}") }
        AdminComputerNote(session.adminText("executors.retainedImport.explain.revoke"))
    }
    AdminComputerButton(session.adminText("common.close"), NessieButtonVariant.Plain, onClick = close)
}

@Composable
private fun AdminComputerIssuerApproval(
    session: AdminSession,
    id: String,
    keyId: String,
    writes: AdminComputerRetainedWrites,
) {
    var challenge by remember(id) { mutableStateOf(AdminComputerChallenge()) }
    val path = "$ADMIN_RETAINED/issuer-enrollments/${segment(id)}"
    fun send() {
        writes.write("send") {
            challenge = AdminComputerChallenge.from(session.post("$path/verification"))
        }
    }
    if (challenge.started && !challenge.expired) {
        AdminComputerCodeFields(session, challenge, { challenge = it }) { send() }
        AdminComputerButton(
            session.adminText("executors.retainedImport.action.issuer"),
            busy = writes.actions.busy == "approve",
        ) {
            writes.run("approve", session.adminText("executors.retainedImport.verificationFailed")) {
                check(challenge.complete)
                val body = JSONObject().put("keyId", keyId).put("delegation", "prospective-source-issuer")
                    .put("ssoVerification", challenge.verification())
                session.post("$path/approve", body)
                challenge = AdminComputerChallenge()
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
    AdminComputerButton(
        session.adminText("executors.review.sendCode"), busy = writes.actions.busy == "send",
    ) { send() }
}

@Composable
internal fun AdminComputerGrantReview(
    session: AdminSession,
    grant: JSONObject,
    writes: AdminComputerRetainedWrites,
    close: () -> Unit,
) {
    val id = grant.text("grantId")
    val status = grant.text("status")
    val selection = grant.obj("selection")
    val threads = selection.strings("threadIds")
    val projects = selection.strings("projectIds")
    NessiePageHeader(
        session.adminText("executors.retainedImport.review.revoke"),
        subtitle = session.adminText("executors.retainedImport.explain.revoke"),
    )
    NessiePageMargin { NessieNotice(session.adminText("executors.retainedImport.importStatus.${status}")) }
    AdminComputerRetainedFacts(session, grant.obj("challenge"), grant.millis("expiresAtMs"))
    NessieSection {
        AdminComputerIdentity(session.adminText("executors.retainedImport.grantId"), id)
        NessieValueRow(
            session.adminText("executors.retainedImport.scope"),
            if (selection.text("kind") == "whole_source") {
                session.adminText("executors.retainedImport.wholeSource")
            } else session.adminText(
                "executors.retainedImport.selected_${session.computerForm(threads.size)}",
                "count" to threads.size,
            ),
        )
    }
    if (threads.isNotEmpty()) {
        NessieSection(title = session.adminText("executors.retainedImport.originalThreads")) {
            threads.forEach { NessieListRow(it, titleLines = 3) }
        }
    }
    if (projects.isNotEmpty()) {
        NessieSection(title = session.adminText("executors.retainedImport.originalProjects")) {
            projects.forEach { NessieListRow(it, titleLines = 3) }
        }
    }
    if (status == "pending" || status == "active") {
        AdminComputerButton(
            session.adminText("executors.retainedImport.action.revoke"), NessieButtonVariant.Secondary,
            destructive = true, busy = writes.actions.busy == "revoke",
        ) { writes.revoke("/grants/${segment(id)}") }
    }
    AdminComputerButton(session.adminText("common.close"), NessieButtonVariant.Plain, onClick = close)
}
