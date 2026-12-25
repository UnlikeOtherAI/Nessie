package works.nessie.chat

/**
 * A newsletter refusal in the app's words. The server names it with a code; its prose is never shown.
 */
internal fun newsletterRefusal(session: PageSession, error: Exception, otherwise: String): String {
    val code = error.refusalCode
    if (code.isEmpty()) return otherwise
    if (code == "NEWSLETTER_NOT_READY") {
        val missing = (error as? PageFailure)?.details?.optJSONArray("missing")
        if (missing != null && missing.length() > 0) {
            val steps = (0 until missing.length()).map {
                newsletterCopy(session, "setup.steps." + missing.optString(it))
            }
            return newsletterCopy(session, "setup.notReady", "steps" to steps.joinToString())
        }
    }
    val key = "errors.$code"
    val sentence = newsletterCopy(session, key)
    return if (sentence == key) otherwise else sentence
}

/** A newsletter command, refused in words that say why. */
internal fun PageActions.newsletter(
    session: PageSession,
    id: String,
    otherwise: String = newsletterCopy(session, "errors.notSaved"),
    run: suspend () -> Unit,
) = submitRecovering(id, { newsletterRefusal(session, it, otherwise) }, run)

/** The plural form of a newsletter sentence for [count], with the count written the reader's way. */
internal fun newsletterCount(session: PageSession, key: String, count: Int, vararg args: Pair<String, Any?>): String {
    val category = android.icu.text.PluralRules.forLocale(session.copy.locale).select(count.toDouble())
    val plural = "${key}_$category"
    val written = java.text.NumberFormat.getIntegerInstance(session.copy.locale).format(count)
    val chosen = if (newsletterCopy(session, plural) == plural) key else plural
    return newsletterCopy(session, chosen, "count" to written, *args)
}
