package works.nessie.chat

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Test

/** docs/standards/connected-mailboxes/delivery.md, "Who hears about it". */
class MailDeliveryAlertTest {
    private fun alert(news: String, conversation: String = "null") =
        JSONObject("""{"kind":"mail_delivery","commsConversationId":$conversation,"mailDelivery":$news}""")

    @Test fun opensTheMailboxOrTheCustomersConversation() {
        val news = """{"source":"mailbox","accountId":"a1","account":"office@example.test"}"""
        assertEquals("/channels/inbox/mail/mailbox/a1", alertDestination(alert(news)))
        assertEquals("/comms/conversations/c1", alertDestination(alert(news, "\"c1\"")))
        assertEquals("/channels/inbox", alertDestination(alert("null")))
    }
}
