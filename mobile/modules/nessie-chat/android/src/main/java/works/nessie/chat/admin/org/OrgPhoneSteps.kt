package works.nessie.chat

import android.graphics.BitmapFactory
import android.util.Base64
import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.FilterQuality
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.unit.dp
import java.text.DateFormat
import java.util.Date
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import org.json.JSONObject
import works.nessie.ui.*

private val undecided = setOf("pending", "reviewing", "provisional")

internal fun needsIdentity(application: JSONObject): Boolean =
    application.obj("verification").text("state") != "not-required"

internal fun orgPhoneStepTitle(session: AdminSession, step: String): String = when (step) {
    "requirements" -> session.adminText("sms.requirements")
    "verification" -> session.adminText("sms.verificationTitle")
    "review" -> session.adminText("sms.review")
    else -> session.adminText("sms.chooseNumber")
}

/**
 * The steps of an application, in the wizard and on its own page. Only the wizard goes [back] a step and
 * closes when it is [done].
 */
@Composable
internal fun OrgPhoneSteps(
    desk: OrgPhoneDesk,
    application: JSONObject,
    business: JSONObject,
    step: String,
    move: (String) -> Unit,
    back: (() -> Unit)? = null,
    done: (() -> Unit)? = null,
) {
    val session = desk.session
    val draft = rememberOrgPhoneDraft(desk, application)
    if (draft == null) {
        NessieSpinner()
        return
    }
    val status = application.text("status")
    val approved = status == "approved"
    val operation = application.obj("operation")
    val checks = needsIdentity(application)
    val verified = !checks || application.obj("verification").text("state") == "verified"
    val proceed by rememberUpdatedState(move)
    LaunchedEffect(step, status) {
        if (step != "review") return@LaunchedEffect
        if (approved && back != null) proceed("chooseNumber")
        // While a submitted application is on screen, the provider is asked for its decision once a minute.
        while (status in undecided) {
            delay(60_000)
            askAgain(desk, application.id)
        }
    }
    when {
        operation.text("state") in OrgPhones.moving -> {
            OrgNote(interrupted(session, operation.text("state")), NessieTone.Warning)
            OrgPhoneOperation(desk, operation)
            StepBack(session, back)
            if (done != null) OrgButton(session.adminText("sms.done"), onClick = done)
        }
        step == "requirements" && OrgPhones.isEditable(application) ->
            OrgPhoneRequirements(draft, application, business, back) {
                proceed(if (checks) "verification" else "review")
            }
        step == "requirements" -> {
            NessieSection { NessieListRow(decision(session, status), titleLines = 5) }
            OrgPhoneSummary(session, application, business)
            OrgButton(when {
                back != null -> session.adminText("sms.next")
                approved -> session.adminText("sms.chooseNumber")
                else -> session.adminText("sms.checkStatus")
            }, primary = true) { move(if (approved) "chooseNumber" else "review") }
            StepBack(session, back)
        }
        step == "verification" -> {
            Identity(desk, application)
            OrgButton(if (back == null) session.adminText("sms.continue") else session.adminText("sms.next"),
                primary = true, enabled = verified) { move("review") }
            StepBack(session, back)
        }
        else -> {
            Review(draft, application, business, verified, move, back, done)
            if (operation.id.isNotEmpty()) OrgPhoneOperation(desk, operation)
        }
    }
}

private suspend fun askAgain(desk: OrgPhoneDesk, applicationId: String) {
    try {
        desk.act("applications/" + segment(applicationId) + "/refresh")
    } catch (cancelled: CancellationException) {
        throw cancelled
    } catch (_: Exception) {
        // The next minute asks again, and Check status says what is wrong.
    }
}

private fun interrupted(session: AdminSession, state: String): String = when (state) {
    "uncertain" -> session.adminText("sms.applicationSubmissionUnconfirmed")
    "pending" -> session.adminText("sms.applicationSubmissionInterrupted")
    else -> session.adminText("sms.applicationSubmissionInProgress")
}

/** What the provider's decision, or its absence, means for the applicant. */
private fun decision(session: AdminSession, status: String): String = when {
    status == "approved" -> session.adminText("sms.approvalReady")
    status != "expired" -> session.adminText("sms.pendingExplanation")
    session.viewer.superAdmin -> session.adminText("sms.approvalExpired")
    else -> session.adminText("sms.approvalExpiredClient")
}

@Composable
private fun StepBack(session: AdminSession, back: (() -> Unit)?, enabled: Boolean = true) {
    if (back != null) OrgButton(session.adminText("sms.back"), enabled = enabled, onClick = back)
}

@Composable
private fun Review(
    draft: OrgPhoneDraft, application: JSONObject, business: JSONObject, verified: Boolean,
    move: (String) -> Unit, back: (() -> Unit)?, done: (() -> Unit)?,
) {
    val desk = draft.desk
    val session = desk.session
    val action = rememberOrgAction(application.id)
    val submission = remember(application.id) { OrgRequestKey() }
    var problem by remember { mutableStateOf<String?>(null) }
    val status = application.text("status")
    val editable = OrgPhones.isEditable(application)
    val approved = status == "approved"
    val busy = action.busy || draft.saving
    val contact = draft.contactEmail ?: draft.fields["email"] ?: business.text("email")
    val path = "applications/" + segment(application.id)
    val heading = when {
        status == "expired" -> OrgPhones.status(session, status)
        editable -> session.adminText("sms.reviewApplication")
        approved -> session.adminText("sms.status.approved")
        else -> session.adminText("sms.applicationSubmitted")
    }
    val country = OrgPhones.country(session, application.text("country"))
    NessieSection {
        NessieListRow(heading, subtitle = if (editable) session.adminText("sms.reviewOutcome", "country" to country)
            else decision(session, status), isEmphasized = true, subtitleLines = 6)
        if (needsIdentity(application) && status != "expired") {
            NessieListRow(session.adminText("sms.verificationTitle"),
                meta = OrgPhones.status(session, application.obj("verification").text("state")))
        }
    }
    if (editable) {
        OrgPhoneSummary(session, application, business)
        OrgField(session.adminText("sms.applicationContactEmail"), contact, {
            if (it != contact) draft.setContactEmail(it)
            problem = null
        }, required = true, help = session.adminText("sms.applicationContactEmailHelp"), error = problem,
            limit = 320, keyboard = OrgEmailKeyboard)
    }
    Timeline(session, application.rows("history"))
    draft.error?.let { OrgNote(it, NessieTone.Danger) }
    OrgProblem(session, action)
    if (editable) {
        OrgPhoneDraftStatus(draft)
        OrgButton(session.adminText("sms.liveSubmitApplication"), primary = true, loading = busy,
            enabled = verified) {
            val email = contact.trim()
            problem = when {
                email.isEmpty() -> session.adminText("common.required")
                !OrgPhoneDraft.isEmail(email) -> session.adminText("sms.contactEmailInvalid")
                else -> null
            }
            if (problem == null) draft.run { row ->
                val revision = row.optInt("revision")
                desk.act("$path/submit", orgBody("revision" to revision, "contactEmail" to email,
                    "idempotencyKey" to submission.of(revision, email)))
            }
        }
        StepBack(session, back, enabled = !busy)
        return
    }
    if (approved) OrgButton(session.adminText("sms.chooseNumber"), primary = true) { move("chooseNumber") }
    else OrgButton(session.adminText("sms.checkStatus"), loading = action.busy) {
        action.run("refresh", { OrgPhones.message(session, it) }) { desk.act("$path/refresh") }
    }
    StepBack(session, back, enabled = !busy)
    if (done != null) OrgButton(session.adminText("sms.done"), onClick = done)
}

@Composable
private fun Timeline(session: AdminSession, events: List<JSONObject>) {
    if (events.isEmpty()) return
    NessieSection {
        for ((index, event) in events.withIndex()) key(index) {
            val lines = listOf(event.text("detail"), OrgFormat.moment(session, event.text("at")))
            NessieListRow(OrgPhones.status(session, event.text("status")),
                subtitle = lines.filter(String::isNotEmpty).joinToString("\n"), subtitleLines = 8)
        }
    }
}

/** Whether the answers are saved, and Retry when they were refused. */
@Composable
internal fun OrgPhoneDraftStatus(draft: OrgPhoneDraft) {
    NessiePageMargin { NessieText(draft.status, role = NessieTextRole.Footnote, color = NessieColorRole.InkMuted) }
    if (draft.error != null) {
        OrgButton(draft.desk.session.adminText("sms.retrySave"), enabled = !draft.saving) { draft.run() }
    }
}

/** The identity check a provider may ask for. It happens on the provider's own page. */
@Composable
private fun Identity(desk: OrgPhoneDesk, application: JSONObject) {
    val session = desk.session
    val action = rememberOrgAction(application.id)
    val check = application.obj("verification")
    val state = check.text("state")
    val url = check.text("url")
    val path = "applications/" + segment(application.id)
    fun run(tail: String, body: JSONObject = JSONObject()) =
        action.run("identity", { OrgPhones.message(session, it) }) { desk.act(path + tail, body) }
    NessieSection(footer = session.adminText("sms.verificationExplanation")) {
        NessieListRow(session.adminText("sms.verifyIdentity"), meta = OrgPhones.status(session, state),
            leading = NessieRowLeading.Icon(NessieIconName.ShieldCheck), isEmphasized = true)
    }
    val words = when (state) {
        "expired" -> session.adminText("sms.verification.expired")
        "unavailable" -> session.adminText("sms.verification.unavailable")
        else -> check.text("detail")
    }
    if (words.isNotEmpty()) OrgNote(words)
    if (state == "required" || state == "waiting") NessieSection {
        IdentityStep(session.adminText("sms.verification.prepare"), NessieIconName.Camera)
        IdentityStep(session.adminText("sms.verification.open"), NessieIconName.ExternalLink)
        IdentityStep(session.adminText("sms.verification.complete"), NessieIconName.ShieldCheck)
        IdentityStep(session.adminText("sms.verification.return"), NessieIconName.Back)
    }
    if (state == "waiting" && url.isNotEmpty()) {
        OrgButton(session.adminText("sms.openThisDevice"), primary = true) { session.openExternal(url) }
        parseTime(check.text("expiresAt"))?.let {
            OrgNote(session.adminText("sms.verification.expires", "time" to shortTime(session, it)))
        }
        val source = check.text("qrImage")
        remember(source) { codePicture(source) }?.let { picture ->
            Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) {
                Image(picture, session.adminText("sms.verification.qrAlt"), Modifier.size(200.dp),
                    filterQuality = FilterQuality.None)
            }
        }
    }
    if (state == "required" || state == "expired" || state == "failed") {
        OrgButton(if (state == "required") session.adminText("sms.startVerification")
            else session.adminText("sms.restartVerification"), primary = true, loading = action.busy) {
            run("/verification", orgBody("revision" to application.optInt("revision")))
        }
    }
    if (state == "waiting" || state == "submitted") {
        OrgButton(session.adminText("sms.checkStatus"), loading = action.busy) { run("/refresh") }
    }
    OrgProblem(session, action)
}

@Composable
private fun IdentityStep(text: String, icon: NessieIconName) =
    NessieListRow(text, leading = NessieRowLeading.Icon(icon), titleLines = 4)

private fun shortTime(session: AdminSession, time: Date): String =
    DateFormat.getTimeInstance(DateFormat.SHORT, session.page.copy.locale).format(time)

private fun codePicture(source: String): ImageBitmap? {
    val prefix = "data:image/png;base64,"
    if (!source.startsWith(prefix)) return null
    val bytes = runCatching { Base64.decode(source.removePrefix(prefix), Base64.DEFAULT) }.getOrNull() ?: return null
    return BitmapFactory.decodeByteArray(bytes, 0, bytes.size)?.asImageBitmap()
}
