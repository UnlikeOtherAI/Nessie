package works.nessie.chat

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Test

class AccountsWidgetDraftTest {
    private val record = JSONObject("""{"revision":3,"appearance":{"devices":["mobile"],"title":"Hi"}}""")

    @Test fun aSecondChangeKeepsTheFirst() {
        val first = AccountsWidgetChange("appearance",
            JSONObject().put("devices", JSONArray(listOf("mobile", "desktop"))))
        val second = AccountsWidgetChange("appearance", JSONObject().put("title", "Hello"))
        val drawn = accountsWidgetDraft(record, listOf(first, second)).getJSONObject("appearance")
        assertEquals("""["mobile","desktop"]""", drawn.getJSONArray("devices").toString())
        assertEquals("Hello", drawn.getString("title"))
        assertEquals("Hi", record.getJSONObject("appearance").getString("title"))
    }

    @Test fun foldersGoOutByIdAlone() {
        val change = AccountsWidgetChange("answerSources",
            JSONArray().put(JSONObject().put("spaceId", "s1").put("name", "Help")))
        val drawn = accountsWidgetDraft(record, listOf(change)).getJSONArray("answerSources")
        assertEquals("Help", drawn.getJSONObject(0).getString("name"))
        assertEquals("""[{"spaceId":"s1"}]""", accountsWidgetWire(change).toString())
    }
}
