package works.nessie.chat

/**
 * Why a form change was refused. A signup form is refused in the newsletter's words and a contact
 * form in its own; the server's prose is never shown.
 */
internal fun formRefusal(session: PageSession, signup: Boolean, error: Exception): String {
    if (signup) return newsletterRefusal(session, error, newsletterCopy(session, "errors.notSaved"))
    val otherwise = formsCopy(session, "errors.notSaved")
    val code = error.refusalCode
    if (code.isEmpty()) return otherwise
    val sentence = formsCopy(session, "errors.$code")
    // The codes it shares with signup forms and newsletters (a list, a mailbox, the CRM) keep their sentences.
    return if (sentence == "errors.$code") newsletterRefusal(session, error, otherwise) else sentence
}

/** A form command, refused in words that say why. */
internal fun PageActions.form(session: PageSession, signup: Boolean, id: String, run: suspend () -> Unit) =
    submitRecovering(id, { formRefusal(session, signup, it) }, run)
