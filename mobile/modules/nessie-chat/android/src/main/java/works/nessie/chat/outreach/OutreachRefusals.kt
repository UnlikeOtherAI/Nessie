package works.nessie.chat

/**
 * The server names a refusal with a code; the sentence for it is the app's. Anything it did not name
 * reads as the caller's own sentence, never as the server's prose.
 */
internal fun outreachRefusal(session: PageSession, error: Exception, otherwise: String): String =
    outreachNamed(session, "r.errors.", error, otherwise)

/** The template screens word the same codes for someone writing, not sending. */
internal fun templateRefusal(session: PageSession, error: Exception, otherwise: String): String =
    outreachNamed(session, "t.errors.", error, otherwise)

private fun outreachNamed(session: PageSession, prefix: String, error: Exception, otherwise: String): String {
    val code = error.refusalCode
    if (code.isEmpty()) return otherwise
    val key = prefix + code
    val sentence = outreachCopy(session, key, "field" to "{{first_name}}")
    return if (sentence == key) otherwise else sentence
}

/** A 4xx answer is known not to have accepted the request. Anything else leaves the outcome unknown. */
internal val Exception.refusedDefinitively: Boolean
    get() {
        val status = (this as? PageFailure)?.code?.removePrefix("HTTP_")?.toIntOrNull() ?: return false
        return status in 400..499 && status != 408 && status != 429
    }

internal fun outreachCount(session: PageSession, key: String, count: Int, vararg args: Pair<String, Any?>): String {
    val language = session.copy.locale.language
    val form = when {
        count == 1 || language == "fr" && count == 0 -> "_one"
        count in 2..4 -> "_few"
        else -> "_other"
    }
    return outreachCopy(session, key + form, "count" to count, *args)
}

/** The status and its moment in one sentence, as the web's lists say it. */
internal fun outreachStatusSentence(session: PageSession, batch: org.json.JSONObject): String {
    fun label(key: String, vararg args: Pair<String, Any?>) = outreachCopy(session, key, *args)
    fun moment(raw: String) = session.copy.date(raw)
    val counts = batch.obj("counts")
    return when (batch.text("status")) {
        "draft" -> label("r.status.editedOn", "when" to moment(batch.text("updatedAt")))
        "proposed" -> label("r.status.proposedSentence")
        "approved" -> label("r.status.scheduledFor",
            "when" to moment(batch.text("scheduledFor").ifEmpty { batch.text("updatedAt") }))
        "sending" -> label("r.status.sentSoFar", "sent" to counts.optInt("sent"),
            "total" to counts.optInt("recipients"))
        "paused" -> moment(batch.obj("paused").text("until")).let { until ->
            if (until.isEmpty()) label("r.status.pausedSentence") else label("r.status.pausedUntil", "when" to until)
        }
        "sent" -> label("r.status.sentOn",
            "when" to moment(batch.text("sentAt").ifEmpty { batch.text("updatedAt") }))
        // Stopping a batch does not unsend what had gone, so the recorded count stands beside the word.
        "cancelled" -> label("r.status.cancelledSentence").let { stopped ->
            if (counts.optInt("recipients") == 0) stopped else stopped + " · " + label("r.status.sentSoFar",
                "sent" to counts.optInt("sent"), "total" to counts.optInt("recipients"))
        }
        "rejected" -> label("r.status.rejectedSentence")
        else -> ""
    }
}
