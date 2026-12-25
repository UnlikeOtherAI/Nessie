package works.nessie.chat

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class TriggerMailboxTest {
    private fun trigger(config: String) =
        JSONObject("""{"type":"event","config":{"events":["comms.email.received"],$config}}""")

    private val options = JSONObject("""{"accounts":[
        {"label":"Post · a@example.invalid","account":{"id":"a1","kind":"mailbox"}},
        {"label":"Gmail · b@example.invalid","account":{"id":"b2","kind":"provider"}}]}""")

    @Test fun theSourceNamesTheAccount() {
        val source = triggerMailbox(trigger("\"emailSource\":{\"account\":{\"id\":\"b2\",\"kind\":\"provider\"}}"))!!
        assertEquals(false, source.legacy)
        assertEquals("Gmail · b@example.invalid", triggerMailboxChoice(source, options)?.getString("label"))
    }

    @Test fun aLegacyFilterMayNameOnlyAnId() {
        val source = triggerMailbox(trigger("\"filter\":{\"connectionId\":\"a1\"}"))!!
        assertEquals(TriggerMailbox("a1", "", legacy = true), source)
        assertEquals("Post · a@example.invalid", triggerMailboxChoice(source, options)?.getString("label"))
    }

    @Test fun anArrivalWatchIsNotOne() {
        assertNull(triggerMailbox(trigger("\"watch\":{}")))
    }
}
