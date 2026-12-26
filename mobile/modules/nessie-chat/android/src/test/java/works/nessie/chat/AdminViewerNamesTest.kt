package works.nessie.chat

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Test

/** `/api/auth/me` sends no names in its context: they come from the teams it lists. */
class AdminViewerNamesTest {
    @Test
    fun aUoaSessionNamesItsActiveTeam() {
        val viewer = AdminViewer(JSONObject(
            """{"auth":{"providerType":"uoa"},"context":{"teamId":"nessie-2"},"memberships":[],
            "uoaTeams":[{"teamId":"a","organizationId":"o","label":"Sales","orgName":"Acme","active":false},
            {"teamId":"b","organizationId":"o","label":"Podpora","orgName":"Acme","active":true}]}""",
        ))

        assertEquals("Podpora", viewer.teamName)
        assertEquals("Acme", viewer.organizationName)
    }

    @Test
    fun aLocalSessionNamesTheTeamItsMembershipsList() {
        val viewer = AdminViewer(JSONObject(
            """{"auth":{"providerType":"local"},"context":{"teamId":"t2"},
            "memberships":[{"organizationId":"o","organizationName":"Acme","projects":[{"projectName":"General",
            "teams":[{"teamId":"t1","teamName":"Sales"},{"teamId":"t2","teamName":"Support"}]}]}]}""",
        ))

        assertEquals("Support", viewer.teamName)
        assertEquals("Acme", viewer.organizationName)
    }
}
