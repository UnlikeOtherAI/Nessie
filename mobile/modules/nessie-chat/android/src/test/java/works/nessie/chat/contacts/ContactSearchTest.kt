package works.nessie.chat

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

class ContactSearchTest {
    @Test fun distinguishesARefusedDirectoryFromAnEmptyOne() {
        fun directory(status: String) = JSONObject("""{"scopes":[{"status":"$status"}],"records":[]}""")
        assertTrue(directory("ready").requireContactDirectory().rows("records").isEmpty())
        assertThrows(IllegalArgumentException::class.java) { directory("UNAVAILABLE").requireContactDirectory() }
    }

    @Test fun hidesPreviouslySubmittedMatchesAndPagingAsSoonAsTextChanges() {
        val first = ContactSearch().edit("Harbour").submit()
        assertEquals("Harbour", first.edit(" Harbour ").query)
        val edited = first.edit("Another")
        assertNull(edited.query)
        assertNull(edited.edit("Harbour").query)
        assertEquals("Another", edited.submit().query)
        assertEquals("", edited.edit("  ").query)
    }
}
