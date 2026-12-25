package works.nessie.chat

import androidx.compose.runtime.Composable
import org.json.JSONObject
import works.nessie.ui.*

/**
 * The mailbox an "Email received" trigger watches, as the web reads it (`emailStateFromTrigger`). A legacy trigger
 * may name only the account's id. An arrival watch has its own words and is not one of these.
 */
internal data class TriggerMailbox(val account: String, val kind: String, val legacy: Boolean)

internal fun triggerMailbox(trigger: JSONObject): TriggerMailbox? {
    if (!TriggerFacts.isEmailReceived(trigger)) return null
    val config = trigger.obj("config")
    if (config.has("watch")) return null
    val account = config.obj("emailSource").obj("account")
    if (account.text("id").isNotEmpty()) return TriggerMailbox(account.text("id"), account.text("kind"), legacy = false)
    val routing = config.obj("mailboxRouting")
    val filter = config.obj("filter")
    val id = routing.text("accountId").ifEmpty { filter.text("connectionId") }
    val kind = when {
        routing.text("source") == "mailbox" || filter.text("source") == "mailbox" -> "mailbox"
        routing.text("source") == "provider" || filter.text("provider") in setOf("google", "microsoft") -> "provider"
        else -> ""
    }
    return TriggerMailbox(id, kind, legacy = true)
}

internal fun triggerMailboxChoice(source: TriggerMailbox, options: JSONObject?): JSONObject? =
    options?.rows("accounts")?.firstOrNull {
        val account = it.obj("account")
        account.text("id") == source.account && (source.kind.isEmpty() || account.text("kind") == source.kind)
    }

/** An agent's choices of mailbox, read once for a whole list of triggers. */
internal class TriggerMailboxes(val options: JSONObject?, val failed: Boolean)

@Composable
internal fun rememberTriggerMailboxes(
    session: PageSession, agent: String, triggers: List<JSONObject>, actions: PageActions,
): TriggerMailboxes {
    val wanted = triggers.any { triggerMailbox(it) != null }
    val path = "/api/v1/workflows/agents/${segment(agent)}/email-trigger-options"
    val read = readPage(path to wanted, actions.version) { if (wanted) session.get(path) else JSONObject() }
    return TriggerMailboxes(read.value?.takeIf { it.has("accounts") }, read.failed)
}

/** Under an email trigger's row: the mailbox, which opens its settings, and what a legacy trigger keeps. */
@Composable
internal fun ConversationTriggerMailbox(session: PageSession, trigger: JSONObject, mailboxes: TriggerMailboxes) {
    val source = triggerMailbox(trigger) ?: return
    val choice = triggerMailboxChoice(source, mailboxes.options)
    NessiePageMargin {
        if (choice != null) {
            val account = choice.obj("account")
            val root = if (choice.optBoolean("personal")) "/settings/accounts/" else "/admin/email-addresses/"
            val prefix = if (account.text("kind") == "provider") "comms:" else "mailbox:"
            NessieLink(choice.text("label"), { session.open(root + prefix + segment(account.text("id"))) })
        } else NessieText(
            when {
                mailboxes.failed -> session.triggerWord("emailReceived.sourceError")
                mailboxes.options == null -> "…"
                else -> session.triggerWord("emailReceived.sourceUnavailable")
            },
            role = NessieTextRole.Caption, color = NessieColorRole.InkSubtle,
        )
    }
    if (source.legacy) NessiePageMargin {
        NessieText(session.triggerWord("emailReceived.legacy"),
            role = NessieTextRole.Caption, color = NessieColorRole.InkSubtle)
    }
}
