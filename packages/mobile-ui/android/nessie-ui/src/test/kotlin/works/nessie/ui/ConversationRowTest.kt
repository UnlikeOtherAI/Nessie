package works.nessie.ui

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class ConversationRowTest {
    @Test
    fun sourceProgressAndFullUnreadCountAreSpokenTogether() {
        val row = ConversationRowContent(
            title = "Faktury",
            preview = "Kontroluji platby",
            time = "09:44",
            unreadCount = 124,
            sourceIcon = NessieIconName.CalendarClock,
            sourceLabel = "Plán",
            runningLabel = "Probíhá",
            failedLabel = null,
            unreadLabel = "124 nepřečtených",
        )
        assertEquals(NessieRowLeading.Icon(NessieIconName.CalendarClock), row.leading)
        assertEquals("Probíhá · Kontroluji platby", row.subtitle)
        assertEquals("Faktury, Plán, Probíhá, Kontroluji platby, 09:44, 124 nepřečtených", row.spokenLabel)
    }

    @Test
    fun projectAndFailureStayVisibleWithoutAPreview() {
        val row = ConversationRowContent(
            "Brightwater", null, null, 103, NessieIconName.Checklist, "Projekt", null, "Selhalo", null,
        )
        assertEquals(NessieRowLeading.Icon(NessieIconName.Checklist), row.leading)
        assertEquals("Selhalo", row.subtitle)
        assertEquals("Brightwater, Projekt, Selhalo, 103", row.spokenLabel)
    }

    @Test
    fun readChatOmitsIncompleteSourceAndStaleUnreadLabel() {
        val chat = ConversationRowContent("Objednávka", null, null, 0, null, null, null, null, "3 nepřečtené")
        assertNull(chat.leading)
        assertNull(chat.subtitle)
        assertEquals("Objednávka", chat.spokenLabel)
        val unlabelled = ConversationRowContent(
            "Objednávka", "Hotovo", null, -1, NessieIconName.Mail, " ", null, null, "?",
        )
        assertNull(unlabelled.leading)
        assertEquals("Hotovo", unlabelled.subtitle)
        assertEquals("Objednávka, Hotovo", unlabelled.spokenLabel)
        val noIcon = ConversationRowContent("Objednávka", null, null, 0, null, "E-mail", null, null, null)
        assertEquals("Objednávka", noIcon.spokenLabel)
    }
}
