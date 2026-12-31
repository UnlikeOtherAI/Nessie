package works.nessie.chat

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class MailAddressesTest {
    @Test fun aCommaInANameNeverMakesAnotherRecipient() {
        assertEquals(listOf("jana@example.com", "b@example.com"),
            recipients("\"Nováková, Jana\" <jana@example.com>, b@example.com"))
        assertEquals(listOf("a@example.com", "b@example.com"), recipients("a@example.com; b@example.com, "))
        // One stray quote does not swallow everyone after it.
        assertEquals(2, recipients("a\"@example.com, b@example.com").size)
    }

    @Test fun whatIsStillTypedStandsAfterTheFinishedRecipients() {
        val text = mailRecipientText(listOf("a@example.com")) + "ja"
        assertEquals(listOf("a@example.com", "ja"), mailRecipientParts(text).map(String::trim))
        assertEquals(listOf("a@example.com", "ja"), recipients(text))
        assertFalse(validMailAddress("ja"))
        assertTrue(validMailAddress("Jana.O'Neil+x@mail.example.co.uk"))
        assertFalse(validMailAddress("jana@localhost"))
    }

    @Test fun aReplyGoesToTheSenderAndNeverToOneself() {
        val to = listOf("Me <me@example.com>", "c@example.com")
        assertEquals(MailReplyPeople(listOf("jana@example.com"), emptyList()),
            mailReplyPeople("\"Nováková, Jana\" <Jana@example.com>", "", to, emptyList(), "ME@example.com", false))
        assertEquals(MailReplyPeople(listOf("jana@example.com", "c@example.com"), listOf("d@example.com")),
            mailReplyPeople("jana@example.com", "", to, listOf("d@example.com", "C@example.com"), "me@example.com", true))
        // Answering one's own message writes to its first recipient again.
        assertEquals(MailReplyPeople(listOf("c@example.com"), emptyList()),
            mailReplyPeople("me@example.com", "", to, emptyList(), "me@example.com", false))
    }

    @Test fun aReplyGoesWhereTheEmailAsks() {
        fun answered(replyTo: String, all: Boolean = false) =
            mailReplyPeople("ada@example.com", replyTo, listOf("c@example.com"), emptyList(), "me@example.com", all).to
        assertEquals(listOf("desk@example.com", "second@example.com"),
            answered("\"Desk, Help\" <Desk@example.com>, second@example.com"))
        assertEquals(listOf("desk@example.com", "c@example.com"), answered("desk@example.com, me@example.com", true))
        // One that names only this mailbox asks for nothing.
        assertEquals(listOf("ada@example.com"), answered("Me <ME@example.com>"))
        // One that cannot be read is never guessed around.
        assertEquals(emptyList<String>(), answered("undisclosed-recipients:;"))
    }

    @Test fun aSendThatBrokeOffIsUnconfirmedNeverFailed() {
        assertEquals("delivery_unknown", mailSendState("failed"))
        assertEquals("cancelled", mailSendState("undone"))
        assertEquals("held", mailSendState("held"))
    }

    @Test fun suggestsAPersonOnceAndNeverOneAlreadyWritten() {
        val people = listOf(MailContact("jana@example.com", "Jana"), MailContact("jana@example.com", ""),
            MailContact("jan@example.com", "Jan"))
        assertEquals(listOf("jana@example.com", "jan@example.com"),
            mailSuggestions(people, "jan", emptyList()).map { it.email })
        assertEquals(listOf("jan@example.com"),
            mailSuggestions(people, "JAN", listOf("Jana@example.com")).map { it.email })
        assertTrue(mailSuggestions(people, " ", emptyList()).isEmpty())
    }

    @Test fun aSubjectKeepsOnePrefix() {
        assertEquals("Re: Offer", mailSubject("Offer", "Re:"))
        assertEquals("RE: Offer", mailSubject("RE: Offer", "Re:"))
        assertEquals("Fwd: Re: Offer", mailSubject("Re: Offer", "Fwd:"))
    }

    @Test fun marksOnlySendersFromOutsideACompany() {
        assertTrue(externalSender("Ada <ada@other.example>", "me@firm.example", false))
        assertFalse(externalSender("Ada <ada@Firm.example>", "me@firm.example", false))
        assertFalse(externalSender("ada@other.example", "me@gmail.com", false))
        assertFalse(externalSender("me@alias.example", "me@firm.example", true))
        assertFalse(externalSender("no address", "me@firm.example", false))
    }
}
