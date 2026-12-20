package works.nessie.chat

import androidx.compose.runtime.Composable
import org.json.JSONObject
import works.nessie.ui.*

private val screenshotTypes = setOf("image/png", "image/jpeg", "image/webp", "image/gif")
private val ticketStates = setOf("pending", "approved", "rejected", "unknown", "completed")
private val ticketImage = Regex("""!\[([^\]]*)]\(([^)\s]*)[^)]*\)""")

internal fun ticketFileMatches(approval: String, id: String, type: String, path: String): Boolean =
    type in screenshotTypes &&
        path.equals("/api/v1/workflows/approvals/$approval/ticket-comment/files/$id", ignoreCase = true)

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
    val read = readPage(Triple(card.session.route.owner, path, live), actions.version) {
        card.session.get("$path/ticket-comment")
    }
    val draft = read.value?.takeIf {
        !read.failed && !read.loading && it.text("approvalId").equals(id, ignoreCase = true) &&
            it.obj("destination").text("provider") == "linear" && it.opt("body") is String &&
            it.text("state") in ticketStates
    }
    val files = draft?.ticketScreenshots(id)
    if (read.loading) {
        NessieSpinner(label = t("Loading the exact comment…"))
    } else if (draft == null || files == null) {
        if (live) NessieErrorState(t("This draft is unavailable or its work access ended. Prepare a new draft."),
            onRetry = actions::refresh, layout = NessieStateLayout.Inline)
        if (context.optBoolean("publicationUnconfirmed")) UnknownPublication(t)
        if (context.optBoolean("publicationPosted")) {
            NessieText(if (context.optBoolean("publicationNotCopied")) {
                t("The comment was posted to Linear. It was not added to this ticket in Nessie. Check Linear to view it.")
            } else t("The comment was posted to Linear."))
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
        for (file in files) {
            CardDownload(card, actions, file.text("filename"), file.text("previewPath"), file.text("filename"))
        }
        actions.error?.let { NessieErrorState(it, layout = NessieStateLayout.Inline) }
        if (draft.optBoolean("awaitsAnswer")) NessieText(t("This comment asks for an answer."))
        if (draft.text("state") == "unknown") UnknownPublication(t)
        if (live && files.isNotEmpty()) {
            NessieNotice(t("Screenshot unavailable. The comment cannot be approved."), tone = NessieTone.Warning)
            NessieLink(t("Open in web"), { card.session.emit("present-web") })
        }
    }
    if (live) ApprovalButtons(card, enabled, draft?.text("state") == "pending" && files?.isEmpty() == true, decide)
}

@Composable
private fun UnknownPublication(t: PageCopy) {
    NessieNotice(t("Could not confirm whether the comment was posted. Check Linear before retrying."),
        tone = NessieTone.Warning)
}
