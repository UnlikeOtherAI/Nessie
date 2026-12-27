package works.nessie.chat

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Test

class ConversationPolicyTest {
    @Test fun editingAnOutcomeKeepsTheAssignedAssistantUntilTheAgentChanges() {
        val work = JSONObject().put("agentId", "assistant").put("principalUserId", "taylor")
            .put("instructions", "Review")
        val saved = JSONObject().put("id", "review").put("description", "First version").put("followUp", work)
        val edit = DecisionOption(saved).copy(description = "Updated", instructions = "  Review again  ")
        val same = edit.selectAgent("assistant").serialize().getJSONObject("followUp")
        assertEquals("assistant", same.getString("agentId"))
        assertEquals("taylor", same.getString("principalUserId"))
        assertEquals("Review again", same.getString("instructions"))
        val replacement = edit.selectAgent("sales").serialize().getJSONObject("followUp")
        assertEquals("sales", replacement.getString("agentId"))
        assertFalse(replacement.has("principalUserId"))
        assertFalse(edit.selectAgent("").serialize().has("followUp"))
        assertFalse(DecisionOption("plain").serialize().has("followUp"))
    }
}
