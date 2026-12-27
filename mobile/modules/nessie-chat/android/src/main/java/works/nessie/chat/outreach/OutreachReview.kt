package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import org.json.JSONObject
import works.nessie.ui.*
import java.util.Locale

private val reviewable = listOf("draft", "proposed")

/**
 * What pressing Send would do, worked out on the server while the person watches, then Send itself.
 * [blocked] is why this person may not press Send on this channel, or empty.
 */
@Composable
internal fun OutreachReview(
    session: PageSession,
    path: String,
    batchId: String,
    blocked: String,
    actions: PageActions,
    close: () -> Unit,
    sent: () -> Unit,
) {
    fun label(key: String) = outreachCopy(session, key)
    var preview by remember(path) { mutableStateOf<JSONObject?>(null) }
    var revision by remember(path) { mutableIntStateOf(-1) }
    var progress by remember(path) { mutableStateOf(JSONObject()) }
    var attempt by remember(path) { mutableIntStateOf(0) }
    var changed by remember(path) { mutableStateOf(false) }
    var failure by remember(path) { mutableStateOf("") }
    var confirming by remember(path) { mutableStateOf(false) }
    // The audience is read a slice a request. A long list takes as long as it takes; Cancel stops it.
    LaunchedEffect(path, attempt) {
        preview = null
        failure = ""
        progress = JSONObject()
        try {
            var result = session.post("$path/review", clientMarketingBody("restart" to true))
            while (result.isNull("preview")) {
                val latest = result.getJSONObject("batch")
                if (latest.text("status") !in reviewable) return@LaunchedEffect sent()
                progress = latest.obj("audienceProgress")
                delay(250)
                result = session.post("$path/review", JSONObject())
            }
            val next = result.getJSONObject("preview")
            val latest = result.getJSONObject("batch")
            require(next.text("batchId") == batchId && latest.id == batchId)
            revision = latest.getInt("revision")
            preview = next
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (error: Exception) {
            failure = outreachRefusal(session, error, label("r.review.failed"))
        }
    }
    val ready = preview
    NessieSection(title = label("r.review.title")) {
        if (changed) PageNote(label("r.review.changed"))
        if (failure.isNotEmpty()) NessieErrorState(failure, onRetry = { attempt++ })
        else if (ready == null) {
            val looked = progress.optInt("looked")
            val total = progress.optInt("total")
            val reading = if (total > 0) outreachCopy(session, "r.review.reading", "looked" to looked,
                "total" to total) else label("r.review.starting")
            PageNote(reading)
            NessiePageMargin { NessieProgressBar(if (total > 0) looked.toFloat() / total else 0f, reading) }
        } else OutreachPreview(session, ready)
    }
    if (failure.isEmpty() && ready != null) {
        val count = ready.optInt("recipients")
        val send = outreachCount(session,
            if (ready.text("scheduledFor").isEmpty()) "r.review.confirm" else "r.review.confirmScheduled", count)
        if (count == 0) PageNote(label("r.review.nobody"))
        else if (blocked.isNotEmpty()) PageNote(blocked)
        else {
            PageNote(label("r.review.irreversible"))
            PageButton(send, actions.busy == null) { confirming = true }
        }
        NessieConfirm(
            isPresented = confirming, title = send, confirmTitle = send, cancelTitle = label("r.actions.cancel"),
            message = label("r.review.irreversible"), destructive = false,
            onDismiss = { confirming = false },
            onConfirm = {
                val expected = revision
                var unconfirmed = false
                actions.submitRecovering("send", { error ->
                    if (unconfirmed) label("r.review.unconfirmed")
                    else outreachRefusal(session, error, label("r.review.sendFailed"))
                }) {
                    try {
                        session.post("$path/send", clientMarketingBody("expectedRevision" to expected))
                        sent()
                    } catch (cancelled: CancellationException) {
                        throw cancelled
                    } catch (error: Exception) {
                        if (error.refusalCode in listOf("OUTREACH_AUDIENCE_NOT_READY",
                                "OUTREACH_REVISION_CONFLICT", "OUTREACH_RENDERING_STALE")) {
                            changed = true
                            attempt++
                            return@submitRecovering
                        }
                        preview = null
                        // A lost answer says nothing about what the server did: the batch itself does.
                        val latest = try {
                            session.get(path)
                        } catch (cancelled: CancellationException) {
                            throw cancelled
                        } catch (_: Exception) {
                            unconfirmed = !error.refusedDefinitively
                            throw error
                        }
                        if (latest.text("status") !in reviewable) sent()
                        else {
                            attempt++
                            throw error
                        }
                    }
                }
            },
        )
    }
    PageButton(label("r.actions.cancel"), actions.busy == null, onClick = close)
}

/** What a batch's Send sends, to whom and at what price: the review, and the card that asks for it. */
@Composable
internal fun OutreachPreview(session: PageSession, preview: JSONObject) {
    fun label(key: String) = outreachCopy(session, key)
    val endpoint = preview.obj("endpoint")
    NessieValueRow(label("r.new.channel"), listOf(endpoint.text("label"), endpoint.text("address"))
        .filter(String::isNotEmpty).joinToString(" · "))
    NessieValueRow(label("r.purpose.label"), label("r.purpose." + preview.text("purpose")))
    NessieValueRow(label("r.recipients.title"), preview.optInt("recipients").toString())
    NessieValueRow(label("r.setup.when"),
        session.copy.date(preview.text("scheduledFor")).ifEmpty { label("r.setup.whenNow") })
    val skipped = preview.obj("skipped")
    for (reason in skipped.keys().asSequence().sorted()) if (skipped.optInt(reason) > 0) {
        NessieValueRow(label("c.skipped.$reason"), skipped.optInt(reason).toString())
    }
    for (entry in preview.rows("languages")) {
        val language = Locale.forLanguageTag(entry.text("language")).getDisplayName(session.copy.locale)
        PageNote(outreachCopy(session, "c.languageRow", "language" to language,
            "count" to entry.optInt("recipients")))
        val sample = entry.optJSONObject("sample")
        if (sample == null) PageNote(label("c.noSample"))
        else {
            if (sample.text("subject").isNotEmpty()) PageNote(sample.text("subject"))
            OutreachWords(session, preview.text("channel"), sample.text("body"))
        }
    }
    val estimate = preview.obj("estimate")
    val credits = estimate.opt("credits") as? Number
    NessieValueRow(label("c.cost"), when {
        credits != null && estimate.text("currency").isNotEmpty() ->
            outreachCopy(session, "c.credits", "credits" to credits, "currency" to estimate.text("currency"))
        preview.text("channel") == "email" -> label("c.free")
        else -> label("c.pricedWhenSent")
    })
    if (!estimate.isNull("segments")) {
        PageNote(outreachCopy(session, "c.segments", "segments" to estimate.optInt("segments")))
    }
    if (estimate.optInt("translations") > 0) NessieValueRow(label("c.translations"),
        outreachCopy(session, "c.translationsValue", "count" to estimate.optInt("translations")))
}

/** A batch's or template's words as the person will read them: an email is formatted, a text is not. */
@Composable
internal fun OutreachWords(session: PageSession, channel: String, words: String) {
    when {
        words.isEmpty() -> return
        channel != "email" -> PageNote(words)
        isCommsEmailHtml(words) -> InboxEmailBody(session, "outreach", words)
        else -> NessiePageMargin { TranscriptText(session, words) }
    }
}
