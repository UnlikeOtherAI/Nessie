package works.nessie.chat

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Test

class SharedDocumentAlertTest {
    @Test fun opensTheSharedItemOrTheRecipientsList() {
        val alert = JSONObject().put("kind", "knowledge_shared")
        assertEquals("/knowledge-base/shared-with-me", alertDestination(alert))
        alert.put("knowledgePageId", "p1")
        assertEquals("/knowledge-base/shared-with-me?pageId=p1", alertDestination(alert))
    }
}
