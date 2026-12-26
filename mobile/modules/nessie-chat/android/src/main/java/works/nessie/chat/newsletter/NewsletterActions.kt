package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*
import java.util.Date
import java.util.TimeZone

/**
 * The step before a campaign command. A send, a schedule and a resume say what will happen, to how
 * many and who is left out, and only then offer the button that does it.
 */
@Composable
internal fun NewsletterCampaignAction(
    session: PageSession,
    path: String,
    campaign: JSONObject,
    detail: JSONObject?,
    listName: String,
    action: String,
    actions: PageActions,
    close: () -> Unit,
) {
    fun label(key: String) = newsletterCopy(session, key)
    val resolving = action == "send" || action == "schedule"
    var audience by remember(action, path) { mutableStateOf<JSONObject?>(null) }
    var audienceUpdatedAt by remember(action, path) { mutableStateOf("") }
    var readFailure by remember(action, path) { mutableStateOf("") }
    var refusal by remember(action, path) { mutableStateOf("") }
    var changed by remember(action, path) { mutableStateOf(false) }
    var attempt by remember(action, path) { mutableIntStateOf(0) }
    var date by remember(action, path) { mutableStateOf(Date(System.currentTimeMillis() + 86_400_000)) }
    var title by remember(action, path) {
        mutableStateOf(if (action == "duplicate") newsletterCopy(session, "duplicate.defaultName",
            "name" to campaign.clientMarketingLabel()).take(120)
        else newsletterCopy(session, "resend.subjectPrefill", "subject" to campaign.text("subject")).take(200))
    }
    var unopened by remember(action, path) { mutableStateOf(false) }
    var newPeople by remember(action, path) { mutableStateOf(false) }
    var approving by remember(action, path) { mutableStateOf(false) }

    // The whole list is read, however long it is: each call moves it on until the server says ready.
    // Read again for the campaign as it is after a refresh, so a change made elsewhere is counted and not waited on.
    val stands = listOf(campaign.optInt("contentRevision", -2), campaign.text("subject"), campaign.text("listId"),
        campaign.obj("sender").text("connectionId"))
    if (resolving) LaunchedEffect(action, path, attempt, stands) {
        audience = null
        readFailure = ""
        try {
            if (session.get(path).text("status") != "draft") {
                // It is no longer a draft, so it went or was scheduled: show what it is now.
                actions.refresh()
                close()
                return@LaunchedEffect
            }
            var result = session.post("$path/audience", clientMarketingBody("restart" to true))
            while (result.text("state") == "resolving") {
                audience = result
                result = session.post("$path/audience", JSONObject())
            }
            val reviewed = session.get(path)
            val same = reviewed.optInt("contentRevision", -1) == campaign.optInt("contentRevision", -2) &&
                reviewed.text("subject") == campaign.text("subject") &&
                reviewed.text("listId") == campaign.text("listId") &&
                reviewed.obj("sender").text("connectionId") == campaign.obj("sender").text("connectionId")
            if (result.text("state") != "ready") readFailure = label("audience.failed")
            else if (!same) {
                changed = true
                actions.refresh()
            } else {
                audienceUpdatedAt = reviewed.text("updatedAt")
                audience = result
            }
        } catch (cancelled: kotlinx.coroutines.CancellationException) { throw cancelled }
        catch (error: Exception) { readFailure = newsletterRefusal(session, error, label("audience.failed")) }
    }

    val count = audience?.optInt("recipients") ?: 0
    val verified = audience?.text("state") == "ready" && count > 0
    val pending = detail?.optInt("pendingRecipients") ?: 0
    val address = campaign.obj("sender").text("address")
    val scheduled = when {
        !date.after(Date()) -> label("schedule.past")
        else -> newsletterCount(session,
            if (campaign.isNull("resend")) "schedule.summary" else "schedule.summaryResend",
            count, "list" to listName, "when" to session.copy.date(wireTime(date)))
    }
    // What the confirmation says, on the screen and again in the dialog.
    val summary = when (action) {
        "send" -> listOf(
            newsletterCount(session, if (campaign.isNull("resend")) "send.body" else "send.bodyResend", count,
                "subject" to campaign.text("subject"), "list" to listName),
            label("send.irreversible"),
        )
        "schedule" -> listOf(scheduled, label("schedule.fixedNow"))
        "resume" -> listOf(
            newsletterCount(session, "resume.confirmation", pending),
            label("resume.email") + ": " + campaign.text("subject"),
            label("resume.sender") + ": " + address.ifEmpty { label("resume.senderUnavailable") },
            label("resume.history"),
        )
        "delete" -> listOf(label("delete.body"))
        "resend" -> listOf(label("resend.lead"))
        "duplicate" -> listOf(label("duplicate.lead"))
        else -> emptyList()
    }

    if (changed) PageNote(label("audience.changed"))
    if (refusal.isNotEmpty()) NessieErrorState(refusal, layout = NessieStateLayout.Inline)
    if (resolving) {
        if (readFailure.isNotEmpty()) NessieErrorState(readFailure, onRetry = { attempt++ })
        else NewsletterAudienceLines(session, audience, !campaign.isNull("resend"))
    }
    if (action == "schedule") {
        NessiePageMargin {
            LocalDateTimeRow(session.copy, label("schedule.when"), date, { date = it },
                mode = NessieDateMode.DateTime, min = Date())
        }
        PageNote(newsletterCopy(session, "schedule.help", "zone" to TimeZone.getDefault().id))
    }
    if (!resolving || verified) for (line in summary) PageNote(line)
    if (action == "resume" && detail?.optBoolean("deliveryInProgress") == true) PageNote(label("resume.finishing"))
    if (action == "duplicate" || action == "resend") {
        ClientMarketingField(label(if (action == "duplicate") "new.name" else "resend.subject"),
            title, { title = it.take(if (action == "duplicate") 120 else 200) })
    }
    if (action == "resend") {
        val available = detail?.obj("resendAudience") ?: JSONObject()
        for ((key, selected, change) in listOf(
            Triple("unopened", unopened, { value: Boolean -> unopened = value }),
            Triple("newPeople", newPeople, { value: Boolean -> newPeople = value }),
        )) {
            val eligible = available.optInt(key)
            if (eligible > 0) NessieSwitchRow(
                newsletterCount(session, "resend.$key", eligible, "list" to listName), selected, change)
        }
    }
    val ready = when (action) {
        "send" -> verified
        "schedule" -> verified && date.after(Date())
        "duplicate" -> title.isNotBlank()
        "resend" -> title.isNotBlank() && (unopened || newPeople)
        "resume" -> detail?.text("status") == "required" && pending > 0 &&
            !detail.optBoolean("deliveryInProgress") && address.isNotBlank()
        else -> true
    }
    val confirm = when (action) {
        "delete" -> label("actions.delete")
        "unschedule" -> label("setup.unschedule")
        "resend" -> label("resend.keepDraft")
        "send" -> newsletterCount(session, "send.confirm", count)
        else -> label("$action.confirm")
    }
    PageButton(confirm, ready && actions.busy == null) { approving = true }
    PageButton(label("actions.cancel"), actions.busy == null, onClick = close)
    val heading = when (action) {
        "delete" -> newsletterCopy(session, "delete.title", "name" to campaign.clientMarketingLabel())
        "unschedule" -> confirm
        else -> label("$action.title")
    }
    NessieConfirm(
        isPresented = approving,
        title = heading,
        confirmTitle = confirm,
        cancelTitle = label("actions.cancel"),
        message = summary.joinToString("\n").ifEmpty { null },
        destructive = action == "delete",
        onDismiss = { approving = false },
        onConfirm = {
            refusal = ""
            changed = false
            actions.submitRecovering(action, { error ->
                val expired = (error as? PageFailure)?.details?.optBoolean("resumeReviewExpired") == true
                val delivers = resolving || action == "resume"
                val said = when {
                    error.refusalCode == "NEWSLETTER_AUDIENCE_NOT_READY" -> label("audience.changed")
                    // No answer: it may have gone. The re-read shows which.
                    delivers && !error.refusedDefinitively -> label("native.statusUnknown")
                    action == "resume" -> label(if (expired) "resume.expired" else "resume.failed")
                    else -> newsletterRefusal(session, error, label(when (action) {
                        "send" -> "send.failed"
                        "schedule" -> "schedule.failed"
                        "resend" -> "resend.failed"
                        "duplicate" -> "duplicate.failed"
                        "delete" -> "delete.failed"
                        else -> "setup.unscheduleFailed"
                    }))
                }
                refusal = said
                if (delivers) {
                    attempt++
                    actions.refresh()
                }
                said
            }) {
                runNewsletterCommand(session, path, campaign, action, NewsletterCommand(
                    reviewedAt = if (audience == null) null else audienceUpdatedAt,
                    date = date, title = title.trim(), unopened = unopened, newPeople = newPeople,
                ))
                audience = null
                close()
                actions.refresh()
            }
        },
    )
}

/** Who gets a campaign, as far as it is known: the reading, then everyone left out. */
@Composable
private fun NewsletterAudienceLines(session: PageSession, audience: JSONObject?, resend: Boolean) {
    fun label(key: String) = newsletterCopy(session, key)
    if (audience == null || audience.text("state") != "ready") {
        val looked = audience?.optInt("looked") ?: 0
        val total = audience?.optInt("total") ?: 0
        val integer = java.text.NumberFormat.getIntegerInstance(session.copy.locale)
        val reading = if (audience == null) label("audience.starting") else newsletterCopy(session,
            "audience.reading", "looked" to integer.format(looked), "total" to integer.format(total))
        PageNote(reading)
        if (total > 0) NessiePageMargin { NessieProgressBar(looked.coerceAtMost(total).toFloat() / total, reading) }
        else NessieSpinner(label = reading)
        return
    }
    val skipped = audience.obj("skipped")
    val reasons = skipped.keys().asSequence().filter { skipped.optInt(it) > 0 }.sorted().toList()
    val left = reasons.sumOf { skipped.optInt(it) }
    if (audience.optInt("recipients") < 1) {
        PageNote(label(if (left > 0) "audience.nobodyLeft" else "audience.nobodyOnList"))
    }
    if (left > 0) {
        PageNote(newsletterCount(session, if (resend) "skipped.leadResend" else "skipped.lead", left))
        for (reason in reasons) PageNote("• " + newsletterCount(session, "skipped.$reason", skipped.optInt(reason)))
    }
}

private data class NewsletterCommand(
    val reviewedAt: String?,
    val date: Date,
    val title: String,
    val unopened: Boolean,
    val newPeople: Boolean,
)

private suspend fun runNewsletterCommand(
    session: PageSession,
    path: String,
    campaign: JSONObject,
    action: String,
    command: NewsletterCommand,
) {
    when (action) {
        "delete" -> {
            session.exchange(path, "DELETE", clientMarketingBody("delete" to true))
            session.open(newsletterHome)
        }
        "send", "schedule" -> {
            val fresh = session.get(path)
            // The same codes the server would answer with, so the sentence is the same.
            if (command.reviewedAt == null) throw newsletterStale("NEWSLETTER_AUDIENCE_NOT_READY")
            if (fresh.text("status") != "draft") throw newsletterStale("NEWSLETTER_NOT_DRAFT")
            if (fresh.text("updatedAt") != command.reviewedAt) throw newsletterStale("NEWSLETTER_AUDIENCE_NOT_READY")
            val input = clientMarketingBody("language" to newsletterCopy(session, "native.languageCode"))
            if (action == "schedule") input.put("at", wireTime(command.date))
            session.post("$path/$action", input)
        }
        "resume" -> resumeNewsletter(session, path, campaign)
        else -> {
            val input = when (action) {
                "duplicate" -> clientMarketingBody("name" to command.title)
                "resend" -> clientMarketingBody("subject" to command.title, "unopened" to command.unopened,
                    "newPeople" to command.newPeople)
                else -> JSONObject()
            }
            val result = session.post("$path/$action", input)
            if (action == "duplicate" || action == "resend") {
                require(result.id.isNotEmpty())
                session.open("$newsletterHome/campaigns/${segment(result.id)}")
            }
        }
    }
}

private fun newsletterStale(code: String) = PageFailure("HTTP_409", JSONObject().put("code", code))

/** The permission review goes on until the server says it is complete. Each call checks more people. */
private suspend fun resumeNewsletter(session: PageSession, path: String, campaign: JSONObject) {
    val authorization = session.get("$path/send-authorization")
    if (authorization.text("status") != "required" || authorization.optBoolean("deliveryInProgress")) {
        throw newsletterStale("")
    }
    val sender = campaign.obj("sender")
    val input = clientMarketingBody(
        "expectedEpochId" to authorization.opt("epochId"),
        "contentRevision" to authorization.optInt("contentRevision"),
        "senderAddress" to sender.text("address"),
        "senderConnectionId" to sender.text("connectionId"),
    )
    var result = session.post("$path/resume", input)
    while (!result.optBoolean("complete")) {
        val reviewId = result.text("reviewId")
        require(reviewId.isNotEmpty())
        result = session.post("$path/resume", input.put("reviewId", reviewId))
    }
}
