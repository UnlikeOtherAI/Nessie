package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.delay
import org.json.JSONObject
import works.nessie.ui.*

/**
 * A batch waiting for its Send. While it waits, the server works out what Send would do as this person,
 * a slice of the list a request; afterwards the review it was answered on is what stands here.
 */
@Composable
internal fun ApprovalOutreach(
    card: ConversationCard, context: JSONObject, status: String, live: Boolean, answers: PageActions,
    decide: (Boolean, Int?, String) -> Unit,
) {
    val session = card.session
    val id = context.text("batchId")
    val target = segment(id)
    if (target.isEmpty()) return NessieNotice(card.t("This request could not be read."), tone = NessieTone.Danger)
    val preview = if (live) outreachApprovalReview(card, id, answers, decide)
        else context.optJSONObject("preview")?.also { OutreachPreview(session, it) }
    if (!live) CardText(card.t(when (status) {
        "approved" -> "Approved. Open the batch to check delivery."
        "rejected" -> "Not approved. Nothing will be sent."
        "cancelled" -> "Cancelled. Nothing will be sent."
        else -> "Approval expired. Nothing will be sent."
    }))
    if (preview != null || !live) {
        CardLink(session, card.t("Open %@", preview?.text("name").orEmpty().ifEmpty { card.t("Outreach") }),
            "/comms/outreach/batches/$target")
    }
}

@Composable
private fun outreachApprovalReview(
    card: ConversationCard, id: String, answers: PageActions, decide: (Boolean, Int?, String) -> Unit,
): JSONObject? {
    val session = card.session
    fun label(key: String) = outreachCopy(session, key)
    val actions = rememberActions()
    val path = "/api/v1/comms/outreach/batches/${segment(id)}/review"
    var progress by remember(id) { mutableStateOf(JSONObject()) }
    var problem by remember(id) { mutableStateOf("") }
    // A refused Send reads the batch again: something about it changed.
    val read = readPageWithPolicy(id, actions.version + answers.version, clearOnAccessLoss = true) {
        problem = ""
        progress = JSONObject()
        try {
            var result = session.post(path, clientMarketingBody("restart" to true))
            while (result.isNull("preview")) {
                progress = result.obj("batch").obj("audienceProgress")
                delay(250)
                result = session.post(path, JSONObject())
            }
            if (!result.obj("batch").id.equals(id, ignoreCase = true)) throw PageFailure("BATCH_MISMATCH")
            result
        } catch (failure: PageFailure) {
            problem = outreachRefusal(session, failure, label("r.review.failed"))
            throw failure
        }
    }
    val result = read.value?.takeUnless { read.loading || read.failed }
    val preview = result?.obj("preview")
    val recipients = preview?.optInt("recipients") ?: 0
    when {
        read.failed -> NessieErrorState(problem.ifEmpty { label("r.review.failed") }, onRetry = actions::refresh,
            layout = NessieStateLayout.Inline)
        preview == null -> {
            val looked = progress.optInt("looked")
            val total = progress.optInt("total")
            val words = if (total > 0) outreachCopy(session, "r.review.reading", "looked" to looked, "total" to total)
                else label("r.review.starting")
            CardText(words)
            NessieProgressBar(if (total > 0) looked.toFloat() / total else 0f, words)
        }
        else -> {
            OutreachPreview(session, preview)
            CardText(label(if (recipients > 0) "r.review.irreversible" else "r.review.nobody"))
        }
    }
    val revision = result?.obj("batch")?.optInt("revision") ?: 0
    ApprovalButtons(card, answers.busy == null, recipients > 0 && revision > 0,
        { accept, _, note -> decide(accept, revision, note) }, approve = "Send")
    return preview
}
