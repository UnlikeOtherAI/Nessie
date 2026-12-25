package works.nessie.chat

import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Before
import org.junit.Test

class FinanceAdmissionLeaseTest {
    @Before fun reset() { FinanceAdmissionLease.clear() }

    private fun route(
        team: String = "team-1",
        org: String = "org-1",
        user: String = "user-1",
        generation: String = "gen-1",
        revision: Int = 1,
    ) = PageRoute(
        owner = "owner-1",
        address = "/finance/live",
        team = team,
        user = user,
        organization = org,
        revision = revision,
        generation = generation,
        origin = "https://api.nessie.works",
    )

    @Test fun leasesAcceptedAdmissionWithinThirtySecondsOnly() {
        val r = route()
        val accepted = FinanceAdmission("sess-1", JSONObject().put("accepted", true), false)
        FinanceAdmissionLease.store(r, "en", active = true, accepted, startedAt = 1_000L, now = 1_050L)

        assertNotNull(FinanceAdmissionLease.valid(r, "en", active = true, now = 5_000L))
        assertNotNull(FinanceAdmissionLease.valid(r, "en", active = true, now = 30_999L))
        assertNull(FinanceAdmissionLease.valid(r, "en", active = true, now = 31_000L))
    }

    @Test fun neverLeasesUnacceptedTermsOrInactiveSession() {
        val r = route()
        val pending = FinanceAdmission("sess-1", JSONObject().put("accepted", false), false)
        FinanceAdmissionLease.store(r, "en", active = true, pending, startedAt = 1_000L, now = 1_050L)
        assertNull(FinanceAdmissionLease.valid(r, "en", active = true, now = 1_100L))

        val accepted = FinanceAdmission("sess-1", JSONObject().put("accepted", true), false)
        FinanceAdmissionLease.store(r, "en", active = false, accepted, startedAt = 1_000L, now = 1_050L)
        assertNull(FinanceAdmissionLease.valid(r, "en", active = true, now = 1_100L))

        FinanceAdmissionLease.store(r, "en", active = true, accepted, startedAt = 1_000L, now = 1_050L)
        assertNull(FinanceAdmissionLease.valid(r, "en", active = false, now = 1_100L))
        assertNull(FinanceAdmissionLease.valid(r, "en", active = true, now = 1_100L))
    }

    @Test fun isolatesTeamsRevisionsLanguagesAndClearsOnWipe() {
        val r1 = route(team = "team-1", revision = 1)
        val r2 = route(team = "team-2", revision = 1)
        val r1Rev2 = route(team = "team-1", revision = 2)
        val accepted = FinanceAdmission("sess-1", JSONObject().put("accepted", true), true)
        FinanceAdmissionLease.store(r1, "en", active = true, accepted, startedAt = 1_000L, now = 1_050L)

        assertNotNull(FinanceAdmissionLease.valid(r1, "en", active = true, now = 2_000L))
        assertNull(FinanceAdmissionLease.valid(r2, "en", active = true, now = 2_000L))
        assertNull(FinanceAdmissionLease.valid(r1Rev2, "en", active = true, now = 2_000L))
        assertNull(FinanceAdmissionLease.valid(r1, "cs", active = true, now = 2_000L))

        FinanceAdmissionLease.clear()
        assertNull(FinanceAdmissionLease.valid(r1, "en", active = true, now = 2_000L))
    }
}
