package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import org.json.JSONObject
import works.nessie.ui.*

/** Review the sharing consequences of exactly the text about to be sent.
 * A translation may change words. It may not silently change who sees a file. */
internal fun needsEmailReview(body: String) = "![" in body || "/documents/" in body

private suspend fun PageSession.checkMedia(body: String) =
    post("/api/v1/comms/email-media/check", JSONObject().put("body", body))

private fun JSONObject.admissible(): Boolean = optJSONArray("refusals")?.length() == 0 &&
    optJSONArray("documents")?.length() == rows("documents").size &&
    rows("documents").all { it.text("pageId").isNotEmpty() && it.text("state") in setOf("shared", "willShare") }

internal class EmailReview(private val session: PageSession, private val body: String) {
    var result by mutableStateOf<JSONObject?>(null)
    var failed by mutableStateOf(false)
    var version by mutableIntStateOf(0)
    val needed = needsEmailReview(body)
    /** The answer for exactly this text is in. */
    val settled get() = !needed || failed || result != null
    val allowed get() = !needed || !failed && result?.admissible() == true

    suspend fun load() {
        failed = false
        result = null
        if (!needed) return
        try {
            delay(250)
            result = session.checkMedia(body)
        } catch (cancelled: CancellationException) { throw cancelled }
        catch (_: Exception) { failed = true }
    }

    suspend fun validate(actual: String) {
        if (!needsEmailReview(actual) && !needed) return
        val reviewed = result
        val next = session.checkMedia(actual)
        if (actual == body) result = next
        check(reviewed != null && next.admissible() && reviewed.toString() == next.toString())
    }
}

@Composable
internal fun rememberEmailReview(session: PageSession, text: String): EmailReview {
    val review = remember(session.route.owner, text) { EmailReview(session, text) }
    LaunchedEffect(review, review.version, LocalGrantRevision.current) { review.load() }
    return review
}

/** The documents the email links to, and what keeps it from being sent. */
@Composable
internal fun EmailReviewNotes(session: PageSession, review: EmailReview) {
    if (!review.needed) return
    val response = review.result
    when {
        review.failed -> NessieErrorState(session.mail("media.checkFailed"), layout = NessieStateLayout.Inline,
            onRetry = { review.version++ })
        response == null -> NessieSpinner(label = session.copy("Loading…"))
        else -> {
            response.rows("documents").forEach {
                val title = it.text("title")
                val note = when (it.text("state")) {
                    "willShare" -> session.mail("media.willShare")
                    "shared" -> session.mail("media.alreadyShared")
                    "cannotShare" -> session.mailMediaProblem("EMAIL_DOCUMENT_NOT_SHAREABLE", title)
                    else -> session.mailMediaProblem("EMAIL_DOCUMENT_UNAVAILABLE", title)
                }
                NessieListRow(title, subtitle = note, subtitleLines = Int.MAX_VALUE)
            }
            response.rows("refusals").forEach {
                NessiePageMargin {
                    NessieNotice(session.mailMediaProblem(it.text("code"), it.text("title")), tone = NessieTone.Danger)
                }
            }
            if (!review.allowed) NessieErrorState(session.mail("media.sendUnavailable"), layout = NessieStateLayout.Inline)
        }
    }
}

@Composable
internal fun EmailMediaReview(session: PageSession, text: String): EmailReview =
    rememberEmailReview(session, text).also { EmailReviewNotes(session, it) }
