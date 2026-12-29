package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.delay
import org.json.JSONObject
import works.nessie.ui.*

private val screenshotTypes = setOf("image/png", "image/jpeg", "image/webp", "image/gif")
private val ticketStates = setOf("pending", "approved", "unknown", "completed")
private val ticketImage = Regex("""!\[([^\]]*)]\(([^)\s]*)[^)]*\)""")

internal fun ticketFileMatches(approval: String, id: String, type: String, path: String): Boolean =
    type in screenshotTypes &&
        path.equals("/api/v1/workflows/approvals/$approval/ticket-comment/files/$id", ignoreCase = true)

internal fun ticketPreviewReviewed(required: List<String>?, reviewed: Set<String>): Boolean =
    required?.all(reviewed::contains) == true

internal fun ticketPreviewOpen(deadline: Long?, now: Long = System.currentTimeMillis()): Boolean =
    deadline != null && now < deadline

internal enum class TicketPublicationReceipt { Posted, NotCopied, Unknown }

internal fun ticketPublicationReceipt(
    posted: Boolean, notCopied: Boolean, unconfirmed: Boolean, draftState: String?,
): TicketPublicationReceipt? = when {
    posted && notCopied -> TicketPublicationReceipt.NotCopied
    posted -> TicketPublicationReceipt.Posted
    unconfirmed || draftState == "unknown" -> TicketPublicationReceipt.Unknown
    else -> null
}

// Do not use rows() here. Discarding an unreadable item could turn a comment
// with a missing screenshot into an apparently complete text-only publication.
private fun JSONObject.ticketScreenshots(approval: String): List<JSONObject>? {
    val entries = optJSONArray("files") ?: return null
    val seen = mutableSetOf<String>()
    return (0 until entries.length()).map { index ->
        val file = entries.optJSONObject(index) ?: return null
        if (!file.hasCardId("id") || !seen.add(file.id.lowercase()) ||
            !ticketFileMatches(approval, file.id, file.text("mime"), file.text("previewPath"))) return null
        file
    }
}

internal fun ticketCommentText(
    body: String, paths: Map<String, String>, describe: (String, Boolean) -> String,
): String = ticketImage.replace(body) { match ->
    val (alt, path) = match.destructured
    val filename = paths[path]
    if (filename != null) describe(filename, true)
    else describe(listOf(alt, path).filter(String::isNotBlank).joinToString(" "), false)
}

@Composable
internal fun ApprovalTicket(
    card: ConversationCard, context: JSONObject, path: String, id: String, live: Boolean, enabled: Boolean,
    decide: (Boolean, Int?, String) -> Unit,
) {
    val t = card.t
    val actions = rememberActions()
    val revision = LocalGrantRevision.current
    val readKey = Triple(card.session.route.owner, path, Triple(live, revision, actions.version))
    val read = readPageWithPolicy(readKey, actions.version, clearOnAccessLoss = true) {
        card.session.get("$path/ticket-comment")
    }
    val candidate = read.value?.takeIf {
        !read.failed && !read.loading && it.text("approvalId").equals(id, ignoreCase = true) &&
            it.obj("destination").text("provider") == "linear" && it.opt("body") is String &&
            it.text("state") in ticketStates
    }
    val expires = candidate?.text("expiresAt")?.let(::parseTime)?.time
    var expired by remember(readKey, expires) { mutableStateOf(!ticketPreviewOpen(expires)) }
    LaunchedEffect(readKey, expires) {
        if (expires != null) {
            delay((expires - System.currentTimeMillis()).coerceAtLeast(0L))
            expired = true
        }
    }
    val draft = candidate?.takeIf { !expired && ticketPreviewOpen(expires) }
    val files = draft?.ticketScreenshots(id)
    val snapshot = draft?.toString()
    var reviewed by remember(readKey, snapshot) { mutableStateOf(emptySet<String>()) }
    var unavailable by remember(readKey, snapshot) { mutableStateOf(emptySet<String>()) }
    val ready = ticketPreviewReviewed(files?.map { it.id }, reviewed)
    fun canApprove() = ready && draft?.text("state") == "pending" &&
        ticketPreviewOpen(expires) && card.session.active()
    val receipt = ticketPublicationReceipt(
        context.optBoolean("publicationPosted"), context.optBoolean("publicationNotCopied"),
        context.optBoolean("publicationUnconfirmed"), draft?.text("state"),
    )
    when (receipt) {
        TicketPublicationReceipt.Posted -> NessieText(t("The comment was posted to Linear."))
        TicketPublicationReceipt.NotCopied -> NessieText(t(
            "The comment was posted to Linear. It was not added to this ticket in Nessie. " +
                "Check Linear to view it."
        ))
        TicketPublicationReceipt.Unknown -> UnknownPublication(t)
        null -> Unit
    }
    if (read.loading) {
        NessieSpinner(label = t("Loading the exact comment…"))
    } else if (draft == null || files == null) {
        if (live && read.failed && !read.accessLost) {
            NessieErrorState(
                t("Could not load this card."), onRetry = actions::refresh, layout = NessieStateLayout.Inline,
            )
        } else if (live) {
            NessieErrorState(t("This draft is unavailable or its work access ended. Prepare a new draft."),
                layout = NessieStateLayout.Inline)
        }
    } else {
        val target = draft.obj("destination")
        val place = listOf("Linear", target.text("externalKey"), target.text("ticketTitle"))
        NessieText(t("Comment to publish"), role = NessieTextRole.LabelStrong)
        NessieText(place.filter(String::isNotBlank).joinToString(" · "))
        val paths = files.associate { it.text("previewPath") to it.text("filename") }
        NessieText(ticketCommentText(draft.text("body"), paths) { label, attached ->
            if (attached) t("[Screenshot: %@]", label) else t("[Picture not shown: %@]", label)
        }, selectable = true)
        val save = rememberMailFileSaver(card.session, actions)
        for (file in files) key(readKey, snapshot, file.id) {
            PageAttachment(card.session, actions, file.text("filename"), file.text("previewPath"),
                file.text("mime"), save, fullResolution = true, sizeBytes = file.optLong("sizeBytes", -1),
                onDisplayed = {
                    reviewed = reviewed + file.id
                    unavailable = unavailable - file.id
                }, onFailure = {
                    reviewed = reviewed - file.id
                    unavailable = unavailable + file.id
                })
        }
        actions.error?.let { NessieErrorState(it, layout = NessieStateLayout.Inline) }
        if (draft.optBoolean("awaitsAnswer")) NessieText(t("This comment asks for an answer."))
        if (live && unavailable.isNotEmpty()) {
            NessieNotice(t("Screenshot unavailable. The comment cannot be approved."), tone = NessieTone.Warning)
        } else if (live && !ready) {
            NessieNotice(t("Review every screenshot before approving."), tone = NessieTone.Info)
        }
    }
    if (live) ApprovalButtons(card, enabled, canApprove(), decide = { accept, version, note ->
        if (!accept || canApprove()) decide(accept, version, note)
    })
}

@Composable
private fun UnknownPublication(t: PageCopy) {
    NessieNotice(t("Could not confirm whether the comment was posted. Check Linear before retrying."),
        tone = NessieTone.Warning)
}
