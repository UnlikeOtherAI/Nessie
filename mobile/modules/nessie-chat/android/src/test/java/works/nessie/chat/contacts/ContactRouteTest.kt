package works.nessie.chat

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class ContactRouteTest {
    @Test fun acceptsProviderKeysOnlyThroughTheSelectedTeam() {
        fun permitted(key: String, team: String = "selected", provider: String = "hubspot") =
            matchesRecordTeam("selected", "hubspot", key, team, provider, "provider-workspace")

        assertTrue(permitted("selected"))
        assertTrue(permitted("provider-workspace"))
        assertFalse(permitted(""))
        assertFalse(permitted("unrelated-workspace"))
        assertFalse(permitted("provider-workspace", team = "other"))
        assertFalse(permitted("provider-workspace", provider = "deepcrm"))
        assertFalse(matchesRecordTeam("selected", "hubspot", "selected", null, null, null))
    }
}
