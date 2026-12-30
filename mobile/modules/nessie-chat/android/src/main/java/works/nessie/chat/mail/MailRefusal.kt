package works.nessie.chat

import org.json.JSONObject

private val mailMediaRefusals = setOf(
    "EMAIL_PICTURE_UNAVAILABLE", "EMAIL_PICTURE_UNSUPPORTED", "EMAIL_PICTURE_TOO_LARGE", "EMAIL_MEDIA_LIMIT",
    "EMAIL_DOCUMENT_UNAVAILABLE", "EMAIL_DOCUMENT_NOT_SHAREABLE", "EMAIL_DOCUMENT_NOT_SHARED",
)

internal val Exception.mailCode: String get() = (this as? PageFailure)?.detail?.text("code").orEmpty()

/** The server answered and refused. A lost or throttled answer leaves open what became of the request. */
internal val Exception.refusedForGood: Boolean
    get() = (this as? PageFailure)?.code?.removePrefix("HTTP_")?.toIntOrNull()?.let {
        it in 400..499 && it !in setOf(408, 429)
    } == true

/** One picture or document that keeps an email from being sent. */
internal fun PageSession.mailMediaProblem(code: String, title: String): String {
    val known = code.takeIf { it in mailMediaRefusals } ?: "EMAIL_DOCUMENT_UNAVAILABLE"
    val name = title.ifEmpty { mail(if (known.startsWith("EMAIL_DOCUMENT_")) "media.document" else "media.picture") }
    return copy("ClientsMail:media.$known", name)
}

/** Every refusal of the mail routes the web has words for, in the person's language. */
internal fun PageSession.mailRefusal(error: Exception, fallback: String): String {
    val code = error.mailCode
    return when {
        code == "ATTACHMENTS_TOO_LARGE" -> mail("filesTooLarge")
        code == "ATTACHMENTS_UNAVAILABLE" -> mail("filesUnavailable")
        code == "ALREADY_SENT" -> mail("compose.alreadySent")
        code == "DELIVERY_UNKNOWN" -> mail("compose.unknownDelivery")
        code == "RECIPIENT_DOMAIN_UNREACHABLE" -> mail("compose.domainUnreachable",
            ((error as? PageFailure)?.details ?: JSONObject()).rows("domains").joinToString { it.text("domain") })
        code in mailMediaRefusals -> {
            val details = (error as? PageFailure)?.details ?: JSONObject()
            details.rows("refusals").map { mailMediaProblem(it.text("code"), it.text("title")) }
                .ifEmpty { listOf(mailMediaProblem(code, details.text("title"))) }.joinToString("\n")
        }
        else -> mailFailure(error, fallback)
    }
}

/** A refusal without words of its own reads as every form's does: by its status, or else as what failed. */
internal fun PageSession.mailFailure(error: Exception, fallback: String): String {
    val known = error.refusalKey("")
    return if (known.isEmpty()) copy.text("ClientsMail", fallback) else copy(known)
}
