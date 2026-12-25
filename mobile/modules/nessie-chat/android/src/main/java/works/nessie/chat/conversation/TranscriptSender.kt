package works.nessie.chat

import java.text.DateFormat
import java.util.UUID
import org.json.JSONObject

private fun JSONObject.authorless() = text("userId").isEmpty() && text("agentId").isEmpty()

/** The webhook that posted this message, named as it was then; empty when a person or an agent wrote it. */
internal fun JSONObject.webhookSender(): String {
    if (!authorless()) return ""
    val hook = obj("metadata").obj("channelWebhook")
    return if (runCatching { UUID.fromString(hook.text("webhookId")) }.isSuccess) hook.text("name") else ""
}

/** The number or address a passive text message came from. */
internal fun JSONObject.smsSender(): String {
    val metadata = obj("metadata")
    return if (authorless() && metadata.optBoolean("personalSmsPassive")) metadata.text("personalSmsSenderAddress")
    else ""
}

/** How often a recurring watch has looked, on the one message it keeps rewriting; empty for any other. */
internal fun watchNote(copy: PageCopy, message: JSONObject): String {
    val watch = message.obj("metadata").obj("watchStatus")
    val at = parseTime(watch.text("lastRunAt")) ?: return ""
    if (!watch.has("runCount")) return ""
    val time = DateFormat.getTimeInstance(DateFormat.SHORT, copy.locale).format(at)
    return copy("message.checkedLast", watch.optInt("runCount"), time)
}
