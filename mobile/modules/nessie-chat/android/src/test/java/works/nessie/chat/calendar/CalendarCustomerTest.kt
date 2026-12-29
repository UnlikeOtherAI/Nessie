package works.nessie.chat

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class CalendarCustomerTest {
    @Test
    fun noConfiguredDirectoryIsDifferentFromNoMatches() {
        val search = PlanCustomerResults()
        search.include(JSONObject().put("scopes", JSONArray()))
        assertTrue(!search.hasDirectory && !search.failed)
        search.include(JSONObject().put("scopes", JSONArray().put(JSONObject().put("status", "ready"))))
        search.include(JSONObject().put("scopes", JSONArray()))
        assertTrue(search.hasDirectory && search.matches.isEmpty() && !search.failed)
    }

    @Test
    fun failedScopeKeepsOtherMatchesAndTheirExactCrmObjects() {
        val search = PlanCustomerResults()
        search.include(JSONObject().put("scopes", JSONArray().put(JSONObject().put("status", "CRM_MAPPING_INVALID"))))
        assertTrue(search.failed && search.matches.isEmpty())
        val rows = JSONArray()
        for (objectId in listOf("people", "companies")) {
            rows.put(JSONObject().put("id", "abc/one").put("provider", "deepcrm").put("teamId", "team")
                .put("objectId", objectId).put("displayName", "Casey"))
        }
        search.include(JSONObject().put("records", rows))
        assertTrue(search.failed)
        val person = search.matches.first().customer
        assertEquals(ClientsRecordScope("objects", "deepcrm", "team", "people"), person.scope)
        assertEquals("abc/one", person.recordId)
        assertNotEquals(search.matches.last().customer, person)
        assertEquals(person, PlanCustomer.of(person.json))
    }
}
