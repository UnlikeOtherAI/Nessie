package works.nessie.chat

import org.json.JSONObject
import java.util.Locale

/** The status word and, when it says more, the sentence that explains it. */
internal fun outreachStatusLine(session: PageSession, batch: JSONObject): String {
    val word = outreachCopy(session, "r.status." + batch.text("status"))
    val sentence = outreachStatusSentence(session, batch)
    return if (sentence.startsWith(word)) sentence else "$word · $sentence"
}

/** A batch in the list: how far it is, where it goes out from, how many it reaches and how many replied. */
internal fun outreachBatchDetail(session: PageSession, batch: JSONObject): String {
    val channel = outreachCopy(session, "r.channels." + batch.text("channel"))
    val endpoint = batch.optJSONObject("endpoint")
    val place = if (endpoint == null) outreachCopy(session, "r.table.channelGone", "channel" to channel)
    else outreachCopy(session, "r.table.via", "channel" to channel, "label" to endpoint.text("label"))
    val counts = batch.obj("counts")
    val people = counts.optInt("recipients")
    // Until the audience is fixed there is no count to give, and nobody has replied to what has not gone.
    val reaches = if (people > 0) outreachCount(session, "r.table.people", people) else ""
    val replied = if (batch.text("status") in setOf("sent", "sending", "paused")) {
        outreachCopy(session, "r.table.replied") + ": " +
            java.text.NumberFormat.getIntegerInstance(session.copy.locale).format(counts.optInt("replied"))
    } else ""
    return listOf(outreachStatusLine(session, batch) + " · " + place, reaches, replied)
        .filter(String::isNotEmpty).joinToString("\n")
}

/** Which channels a template has wording for, in which languages, and how much of it waits for Meta. */
internal fun outreachWordingSummary(session: PageSession, template: JSONObject): String {
    val variants = template.rows("variants")
    if (variants.isEmpty()) return outreachCopy(session, "t.list.noWording")
    val current = variants.filter { row ->
        variants.none {
            it.text("channel") == row.text("channel") && it.text("language") == row.text("language") &&
                it.optInt("revision") > row.optInt("revision")
        }
    }
    val channels = listOf("email", "sms", "whatsapp")
        .filter { channel -> current.any { it.text("channel") == channel } }
    val languages = current.map { it.text("language") }.distinct()
        .map { Locale.forLanguageTag(it).getDisplayName(session.copy.locale) }.sorted()
    val waiting = current.count { it.text("approvalState") == "submitted" }
    return listOf(channels.joinToString(" · ") { outreachCopy(session, "r.channels.$it") }, languages.joinToString(),
        if (waiting > 0) outreachCount(session, "t.list.waiting", waiting) else "")
        .filter(String::isNotEmpty).joinToString("\n")
}
