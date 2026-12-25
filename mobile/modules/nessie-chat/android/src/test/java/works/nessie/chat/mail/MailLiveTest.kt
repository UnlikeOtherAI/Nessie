package works.nessie.chat

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class MailLiveTest {
    private val open = AndroidMailAccount("gmail", "one")

    private fun event(name: String, data: String) = PageEvent(name, "", data)

    @Test fun theOpenMailboxIsReadAgainForEveryMailEvent() {
        for (name in listOf("mail.changed", "mail.account.updated", "mail.send.settled")) {
            assertEquals(MailNews.Mail, mailNews(event(name, """{"accountId":"one","source":"gmail"}"""), open))
        }
    }

    @Test fun anotherMailboxChangesItsCountOnlyUnlessAllInboxesIsOpen() {
        val other = event("mail.changed", """{"accountId":"two","source":"mailbox"}""")
        assertEquals(MailNews.Mailboxes, mailNews(other, open))
        assertEquals(MailNews.Mail, mailNews(other, null))
        val sameId = event("mail.changed", """{"accountId":"one","source":"microsoft"}""")
        assertEquals(MailNews.Mailboxes, mailNews(sameId, open))
    }

    @Test fun aGapReadsEverythingAndOtherEventsNothing() {
        assertEquals(MailNews.Mail, mailNews(event("realtime.gap", "{}"), open))
        assertEquals(MailNews.None, mailNews(event("message.new", """{"accountId":"one","source":"gmail"}"""), open))
        assertEquals(MailNews.None, mailNews(event("mail.changed", "{}"), open))
    }

    @Test fun onlyAnEndedMailboxIsLetGo() {
        val ended = event("mail.changed", """{"accountId":"one","source":"gmail","accessEnded":true}""")
        assertEquals(open, mailAccessEnded(ended))
        assertNull(mailAccessEnded(event("mail.changed", """{"accountId":"one","source":"gmail"}""")))
    }
}
