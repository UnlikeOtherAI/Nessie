package works.nessie.chat

import androidx.compose.runtime.mutableStateMapOf
import org.json.JSONObject

/** What a list last said of one conversation. */
internal data class MailListedRow(val unread: Boolean, val flagged: Boolean, val snippet: String)

/**
 * The conversation itself does not tell whether it is flagged or unread; only its row in a list does. Held in
 * memory for the signed-in person only, and never written down.
 */
internal object MailListedRows {
    private data class Key(val person: String, val account: AndroidMailAccount, val thread: String)

    private const val LIMIT = 2_000
    private val rows = mutableStateMapOf<Key, MailListedRow>()

    private fun person(session: PageSession) =
        listOf(session.route.origin, session.route.user, session.route.team).joinToString("|")

    private fun key(session: PageSession, account: AndroidMailAccount, thread: String) =
        Key(person(session), account, thread)

    fun of(session: PageSession, account: AndroidMailAccount, thread: String): MailListedRow? =
        rows[key(session, account, thread)]

    fun note(session: PageSession, listed: Map<MailSelectionId, JSONObject>) {
        val person = person(session)
        if (rows.size > LIMIT || rows.keys.any { it.person != person }) rows.clear()
        for ((id, row) in listed) {
            rows[Key(person, id.account, id.thread)] =
                MailListedRow(row.optBoolean("unread"), row.optBoolean("flagged"), row.text("snippet"))
        }
    }

    /** What an action the server confirmed made of the conversation. */
    fun apply(session: PageSession, account: AndroidMailAccount, thread: String, action: String) {
        val name = key(session, account, thread)
        val row = rows[name] ?: MailListedRow(unread = false, flagged = false, snippet = "")
        rows[name] = when (action) {
            "flag", "unflag" -> row.copy(flagged = action == "flag")
            "mark_read", "mark_unread" -> row.copy(unread = action == "mark_unread")
            else -> return
        }
    }
}
