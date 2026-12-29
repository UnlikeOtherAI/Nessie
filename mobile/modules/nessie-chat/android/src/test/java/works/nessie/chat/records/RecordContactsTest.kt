package works.nessie.chat

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Test

class RecordContactsTest {
    private fun link(id: String, contactId: String) = JSONObject().put("id", id).put("contactId", contactId)
    private val rows = listOf(link("email", "a"), link("phone", "b"), link("other", "a"))

    private fun ready(id: String, vararg links: String, team: String = "t1"): JSONObject {
        val identities = JSONArray(links.map { JSONObject().put("id", it) })
        val contact = JSONObject().put("id", id).put("teamId", team).put("identities", identities)
        return JSONObject().put("status", "ready").put("contact", contact)
    }

    @Test
    fun failedOrMovedLinksCannotMakeTheSecondContactPrimary() {
        val second = mapOf("b" to ready("b", "phone"))
        assertThrows(IllegalArgumentException::class.java) { resolveRecordContacts("t1", rows, second) }
        for (first in listOf(
            JSONObject().put("status", "merged"), ready("a", "email"), ready("b", "email", "other"),
            ready("a", "email", "other", team = "t2"),
        )) {
            assertThrows(IllegalArgumentException::class.java) {
                resolveRecordContacts("t1", rows, second + ("a" to first))
            }
        }
        val recovered = resolveRecordContacts("t1", rows, second + ("a" to ready("a", "email", "other")))
        assertEquals(listOf("a", "b"), recovered.contacts.map { it.id })
        assertEquals(setOf("email", "phone", "other"), recovered.linked)
        assertEquals(emptyList<JSONObject>(), resolveRecordContacts("t1", emptyList(), emptyMap()).contacts)
    }
}
