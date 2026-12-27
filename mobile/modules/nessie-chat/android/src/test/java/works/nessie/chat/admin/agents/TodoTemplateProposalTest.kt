package works.nessie.chat

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class TodoTemplateProposalTest {
    @Test fun onlyTheReviewedDraftCanCarryItsDecision() {
        val template = JSONObject()
            .put("id", "t").put("agentId", "a").put("version", 2)
            .put("status", "draft").put("authorType", "agent")
        val context = JSONObject().put("templateId", "t").put("version", 1)
        val request = JSONObject()
            .put("action", "agent.todo_template.publish").put("agentId", "a")
            .put("context", context).put("status", "pending")
        val rows = listOf(request)
        assertNull(templateProposalStatus(rows, template))
        context.put("version", 2)
        assertEquals("pending", templateProposalStatus(rows, template))
        request.put("status", "rejected")
        assertEquals("rejected", templateProposalStatus(rows, template))
        request.put("agentId", "other")
        assertNull(templateProposalStatus(rows, template))
        request.put("agentId", "a")
        for (status in listOf("active", "archived")) {
            assertNull(templateProposalStatus(rows, template.put("status", status)))
        }
    }
}
