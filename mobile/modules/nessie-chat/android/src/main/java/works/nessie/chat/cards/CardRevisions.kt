package works.nessie.chat

import androidx.compose.runtime.compositionLocalOf

/**
 * Live state that open cards read to know they should read themselves again. A card id moves its own
 * revision; `everything` moves when something changed that names no card. As `ChatCardRevisions` on iOS.
 */
internal data class ChatCardRevisions(val byCard: Map<String, Int> = emptyMap(), val everything: Int = 0) {
    fun revision(card: String) = everything + (byCard[card] ?: 0)

    fun bump(card: String = "") = if (card.isEmpty()) copy(everything = everything + 1)
        else copy(byCard = byCard + (card to (byCard[card] ?: 0) + 1))

    /** What one realtime event of the open conversation changes for the cards on screen. */
    fun after(event: String, card: String, here: Boolean): ChatCardRevisions = when (event) {
        "card.updated" -> bump(card)
        "message.updated", "message.disclosure.changed" -> if (here) bump() else this
        // These name a call or an approval, not the message that shows it: every card reads again.
        "realtime.gap", "approval.needed", "approval.resolved", "call.updated", "call.invite.updated" -> bump()
        else -> this
    }
}

internal val LocalChatCardRevisions = compositionLocalOf { ChatCardRevisions() }
