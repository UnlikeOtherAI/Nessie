package works.nessie.chat

import org.junit.Assert.*
import org.junit.Test

class NewsletterSetupTest {
    @Test fun followsCampaignThenListThenTeam() {
        assertEquals(NewsletterFollowUp("campaign", ""), newsletterFollowUp("campaign", "list", "team"))
        assertEquals(NewsletterFollowUp("list", "fromList"), newsletterFollowUp("", "list", "team"))
        assertEquals(NewsletterFollowUp("team", "fromDefault"), newsletterFollowUp("", "", "team"))
        assertEquals(NewsletterFollowUp("", "nobody"), newsletterFollowUp("", "", ""))
    }

    @Test fun aTestNeedsMailButDoesNotUseTheAudience() {
        assertEquals(listOf("recipients"), newsletterMissingSteps(false, true, "Subject", true))
        assertEquals(listOf("sender", "subject", "content"), newsletterMissingSteps(true, false, "  ", false))
        assertTrue(newsletterMissingSteps(true, true, "Subject", true).isEmpty())
    }
}
