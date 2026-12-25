package works.nessie.chat

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.input.KeyboardType
import kotlinx.coroutines.CancellationException
import org.json.JSONObject
import works.nessie.ui.*

/**
 * The one-time review a press on a Computers card answers with. The confirmation token stays in this object,
 * in memory: it goes only into the calls that confirm, cancel or verify this one change. Deliberately not a
 * data class, so nothing prints it.
 */
internal class ExecutorReview(val id: String, val promotion: Boolean, val token: String) {
    val path = "/api/v1/executors/" +
        (if (promotion) "executor-workspace-promotions/" else "executor-access-changes/") + segment(id)

    companion object {
        fun of(result: JSONObject): ExecutorReview? {
            val review = result.obj("executorReview")
            val token = review.text("confirmationToken")
            if (result.text("status") != "open" || token.isEmpty()) return null
            val change = review.text("accessChangeId")
            val promotion = review.text("promotionId")
            return when {
                cardUuid.matches(change) -> ExecutorReview(change, false, token)
                cardUuid.matches(promotion) -> ExecutorReview(promotion, true, token)
                else -> null
            }
        }
    }
}

/** The prepared record and what it refers to, as read for the person looking at it. */
private class ExecutorRecord(
    val data: JSONObject,
    val revisions: List<JSONObject> = emptyList(),
    val agent: String? = null,
    val person: String? = null,
    val problem: String? = null,
)

private val sixDigits = Regex("[0-9]{6}")

/** The names and permissions a change refers to. One that cannot be read is said, and only cancelling is left. */
private suspend fun readExecutorRecord(session: PageSession, review: ExecutorReview, t: PageCopy): ExecutorRecord {
    val data = session.get(review.path)
    if (review.promotion) return ExecutorRecord(data)
    val change = data.obj("change")
    val agentId = executorAgentId(change)
    val personId = executorPersonId(change)
    var agent: String? = null
    var person: String? = null
    return try {
        if (agentId.isNotEmpty()) {
            agent = session.page("/api/v1/agents?scope=all").rows("data").firstOrNull { it.id == agentId }
                ?.text("name")
        }
        if (personId.isNotEmpty()) {
            person = session.page("/api/v1/identity/users").rows("data").firstOrNull { it.id == personId }
                ?.text("displayName")
        }
        val access = session.get("/api/v1/executors/${segment(data.text("executorId"))}/access")
        ExecutorRecord(data, access.rows("descriptorRevisions"), agent, person)
    } catch (failure: PageFailure) {
        val problem = failure.detail?.text("message").orEmpty().ifEmpty { t("This card is unavailable.") }
        ExecutorRecord(data, agent = agent, person = person, problem = problem)
    }
}

/** The review of one prepared Computers change, over the card that asked for it. */
@Composable
internal fun CardExecutorReview(card: ConversationCard, review: ExecutorReview, close: () -> Unit) {
    val t = card.t
    val session = card.session
    val actions = rememberActions()
    var record by remember(review) { mutableStateOf<ExecutorRecord?>(null) }
    var failed by remember(review) { mutableStateOf(false) }
    var attempt by remember(review) { mutableIntStateOf(0) }
    var password by remember(review) { mutableStateOf("") }
    var code by remember(review) { mutableStateOf("") }
    var authenticator by remember(review) { mutableStateOf("") }
    var challenge by remember(review) { mutableStateOf("") }
    var needsAuthenticator by remember(review) { mutableStateOf(false) }

    LaunchedEffect(review, attempt) {
        failed = false
        try {
            record = readExecutorRecord(session, review, t)
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (failure: Exception) {
            failed = true
        }
    }

    val read = record
    val data = read?.data ?: JSONObject()
    val change = data.obj("change")
    val copy = executorChangeCopy(t, change, read?.agent, read?.person)
    val method = data.text("verificationMethod")
    val verifies = data.optBoolean("requiresFreshVerification")
    val usesCode = !review.promotion && verifies && method == "sso_code"
    val unsupported = !review.promotion && verifies && method != "password" && !usesCode
    val usesPassword = review.promotion || (verifies && method == "password")
    val revisions = read?.revisions.orEmpty()
    val latest = revisions.maxByOrNull { it.optInt("revision") }
    val named = revisions.firstOrNull { it.optInt("revision") == change.optInt("revision", -1) }
    val descriptor = change.text("kind") == "descriptor_review"
    val policyFound = !descriptor || named != null
    val grantsAll = change.text("kind") in setOf("agent_executor_access", "agent_executor_grant") &&
        change.text("state") == "allowed"
    val grantReady = !grantsAll || latest?.text("reviewStatus") == "active"
    val codesReady = !usesCode || challenge.isEmpty() ||
        (sixDigits.matches(code) && (!needsAuthenticator || sixDigits.matches(authenticator)))
    val canConfirm = read != null && actions.busy == null && data.text("status") == "pending" &&
        (!usesPassword || password.isNotEmpty()) &&
        (review.promotion || (!unsupported && copy.reviewable && policyFound && grantReady && codesReady))

    fun send(step: String, fallback: String, work: suspend () -> Unit) {
        actions.submitRecovering(step, { failure ->
            (failure as? PageFailure)?.detail?.text("message").orEmpty().ifEmpty { fallback }
        }, work)
    }
    fun sendCode() = send("code", t("Unable to send a new code.")) {
        val answer = session.post(review.path + "/verification", cardJson("confirmationToken" to review.token))
        challenge = answer.text("challengeId").ifEmpty { throw PageFailure("MISSING_CHALLENGE") }
        needsAuthenticator = answer.optBoolean("twoFactorRequired")
        code = ""
        authenticator = ""
    }
    fun confirm() {
        if (!canConfirm) return
        if (usesCode && challenge.isEmpty()) {
            sendCode()
            return
        }
        val body = cardJson("confirmationToken" to review.token)
        if (usesCode) {
            val proof = cardJson("challengeId" to challenge, "code" to code)
            if (needsAuthenticator) proof.put("twoFactorCode", authenticator)
            body.put("ssoVerification", proof)
        } else if (usesPassword) body.put("currentPassword", password)
        val fallback = if (review.promotion) t("Unable to promote workspace draft.")
        else t("Unable to confirm access change.")
        send("confirm", fallback) {
            session.post(review.path + "/confirm", body)
            close()
        }
    }
    fun reject() {
        val fallback = if (review.promotion) t("Unable to reject workspace promotion.")
        else t("Unable to reject access change.")
        send("reject", fallback) {
            session.post(review.path + "/reject", cardJson("confirmationToken" to review.token))
            close()
        }
    }

    val title = when {
        review.promotion -> t("Confirm workspace promotion")
        read == null -> t("Review computer change")
        else -> copy.title
    }
    val confirmLabel = when {
        review.promotion -> t("Confirm promotion")
        usesCode && challenge.isEmpty() ->
            if (actions.busy == "code") t("Sending code…") else t("Send code to approve")
        read == null -> t("Confirm")
        else -> copy.action
    }
    NessieSheet(
        title, true, { if (actions.busy == null) close() }, size = NessieSheetSize.Large,
        confirm = NessieSheetAction(
            confirmLabel, enabled = canConfirm, isLoading = actions.busy == "confirm", onClick = ::confirm,
        ),
    ) {
        Column(
            Modifier.padding(horizontal = NessieSpace.s16),
            verticalArrangement = Arrangement.spacedBy(NessieSpace.s12),
        ) {
            if (read == null) {
                if (failed) NessieErrorState(
                    if (review.promotion) t("This prepared promotion could not be loaded. It may have expired.")
                    else t("This prepared change could not be loaded. It may have expired."),
                    layout = NessieStateLayout.Inline, onRetry = { attempt++ },
                ) else NessieSpinner(
                    label = if (review.promotion) t("Loading prepared promotion…")
                    else t("Loading prepared change…"),
                )
                return@Column
            }
            if (review.promotion) {
                NessieText(t(
                    "Applying writes to the folder on the computer only if the computer rebuilds the same file list " +
                        "and the folder has not changed.",
                ))
                NessieText(
                    t(
                        "Reviewed changes to apply: %1\$@. Expires at %2\$@.", data.optInt("changeCount").toString(),
                        t.date(data.text("expiresAt")),
                    ),
                    role = NessieTextRole.Footnote, color = NessieColorRole.InkMuted,
                )
                NessieText(
                    data.text("manifestDigest"), role = NessieTextRole.Footnote, color = NessieColorRole.InkMuted,
                )
            } else {
                NessieText(copy.description)
                val terms = when {
                    descriptor && named != null -> executorPermissions(t, named, named.cardStrings("operationKeys"))
                    grantsAll && latest != null && grantReady -> executorPermissions(
                        t, latest, executorWholeSuite(latest.cardStrings("operationKeys")),
                    )
                    else -> emptyList()
                }
                terms.forEach { term ->
                    if (term.warning) NessieNotice(term.text, tone = NessieTone.Warning)
                    else NessieText(term.text, role = NessieTextRole.Footnote)
                }
                if (grantsAll && !grantReady) {
                    NessieNotice(t("Approve the machine’s permissions before adding an agent."))
                } else if (grantsAll && latest?.cardStrings("operationKeys")?.contains("workspace.promote") == true) {
                    NessieNotice(t("Applying draft changes to the machine still requires a person’s approval."))
                }
                if (!policyFound) NessieNotice(
                    t("The computer’s permissions could not be loaded. Close this change and try again."),
                    tone = NessieTone.Danger,
                )
                if (unsupported) NessieNotice(
                    t("Your sign-in provider does not yet support the extra identity check needed for this change."),
                    tone = NessieTone.Danger,
                )
                read.problem?.let { NessieNotice(it, tone = NessieTone.Danger) }
            }
            if (usesPassword) NessieFormField(t("Confirm with current password")) {
                SecretOnScreen(password.isNotEmpty())
                NessieTextField(password, { password = it }, t("Confirm with current password"), isSecure = true)
            }
            if (usesCode) {
                NessieText(
                    if (challenge.isEmpty()) {
                        t("To protect your computer, confirm this change with a code sent to your sign-in email.")
                    } else t("We sent a code to your sign-in email. Enter it to approve this change."),
                    role = NessieTextRole.Footnote, color = NessieColorRole.InkMuted,
                )
                if (challenge.isNotEmpty()) {
                    val numeric = KeyboardOptions(keyboardType = KeyboardType.Number)
                    NessieFormField(t("Email verification code")) {
                        NessieTextField(
                            code, { code = it.trim() }, t("Email verification code"), maxLength = 6,
                            keyboardOptions = numeric,
                        )
                    }
                    if (needsAuthenticator) NessieFormField(t("Authenticator code")) {
                        NessieTextField(
                            authenticator, { authenticator = it.trim() }, t("Authenticator code"), maxLength = 6,
                            keyboardOptions = numeric,
                        )
                    }
                    NessieLink(t("Send a new code"), onClick = { sendCode() })
                }
            }
            actions.error?.let { NessieNotice(it, tone = NessieTone.Danger) }
            NessieButton(
                if (review.promotion) t("Reject") else t("Cancel change"), onClick = { reject() },
                destructive = true, enabled = actions.busy == null,
            )
        }
    }
}
