package works.nessie.chat

import android.net.Uri
import org.json.JSONObject
import java.util.UUID

internal data class MailProposal(val fields: JSONObject, val inReplyTo: String)

internal fun mailIdentifier(value: String): Boolean =
    runCatching { UUID.fromString(value).toString().equals(value, ignoreCase = true) }.getOrDefault(false)

private fun Uri.proposalQuery(): Map<String, String> {
    val names = encodedQuery?.split('&')?.map { it.substringBefore('=') }.orEmpty()
    check(names.size == names.distinct().size && names.all { it in setOf("folder", "threadId", "agentCard") })
    return names.associateWith { checkNotNull(getQueryParameter(it)).also { value -> check(value.isNotEmpty()) } }
}

// Edit preserves a partial form. The card service omits cleared fields,
// including optional recipients. Never restore them from the card defaults.
internal fun mailProposalFields(read: (String) -> Any?): Map<String, String> =
    listOf("to", "cc", "bcc", "subject", "body").associate { name ->
        val value = read(name) ?: ""
        check(value is String)
        val key = if (name == "body" || name == "subject") name else name + "Text"
        key to value
    }

/** The server-owned edit action pins the sender and reply. Never trust recipient
 * fields, sender identity or reply metadata supplied on a deep link. */
internal suspend fun PageSession.mailProposal(
    account: AndroidMailAccount, folder: String?, thread: String,
): MailProposal? {
    if ("agentCard" !in uri.queryParameterNames) return null
    val params = uri.proposalQuery()
    val cardId = checkNotNull(params["agentCard"])
    val path = uri.encodedPath
    check(path == account.path + "/compose" || path == "/mail/${account.source}/${account.id}/compose")
    check(mailIdentifier(cardId) && mailIdentifier(account.id) && account.source in setOf("gmail", "mailbox"))
    check(uri.isRelative && uri.authority == null && uri.fragment == null)
    val card = get("/api/v1/agents/agent-cards/$cardId")
    val reference = card.obj("mailCompose")
    val href = card.rows("actions").single { it.text("key") == "edit" }.text("href")
    val target = Uri.parse(href)
    check(target.isRelative && target.authority == null && target.encodedPath == path && target.fragment == null)
    check(target.proposalQuery() == params - "agentCard")
    check(card.text("cardId") == cardId && reference.text("source") == account.source &&
        reference.text("accountId") == account.id && reference.text("folder") == folder.orEmpty() &&
        reference.text("threadId") == thread)
    val resolution = card.obj("resolution")
    check(resolution.text("actionKey") == "edit")
    val values = resolution.getJSONObject("values")
    return MailProposal(JSONObject(mailProposalFields(values::opt)), reference.text("inReplyTo"))
}
