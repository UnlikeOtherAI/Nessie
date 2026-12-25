package works.nessie.session

import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class SessionCoreTest {
    private val original = AccountSlot.original

    @Test fun theNextCredentialIsStoredBeforeItsBearerIsUsed() = runBlocking {
        val phone = Phone.signedIn()
        val before = phone.core.current?.generation
        phone.answers { _, _ -> reply(200, session("bearer-2"), "nessie_refresh=cred-2") }
        assertEquals("bearer-2", phone.core.renew("bearer-1"))
        phone.journal += "returned"
        assertEquals(listOf("POST /api/auth/refresh", "store cred-2", "returned"), phone.journal)
        val request = phone.requests.single()
        assertEquals("nessie_refresh=cred-1", request.header("Cookie"))
        assertEquals("native-android", request.header("x-nessie-session-client"))
        assertEquals("https://app.test", request.header("Origin"))
        assertNull(request.header("Authorization"))
        assertNull(request.header("x-nessie-account-slot"))
        assertEquals("A renewal keeps the generation", before, phone.core.current?.generation)
        assertEquals(listOf("bearer-2"), phone.events.map { it.session?.token })
    }

    @Test fun aRenewalThatLandsOnAnotherTeamLendsItsBearerToNobody() = runBlocking {
        val phone = Phone.signedIn()
        val before = phone.core.current?.generation
        phone.answers { _, _ -> reply(200, session("bearer-2", team = "blue"), "nessie_refresh=cred-2") }
        assertNull(phone.core.renew("bearer-1"))
        assertEquals("bearer-2", phone.core.current?.token)
        assertNotEquals(before, phone.core.current?.generation)
        assertEquals("blue", phone.events.single().session?.scope?.team)
        assertNull(phone.core.renew("somebody-else"))
        assertNull(phone.core.bearers.generation("somebody-else"))
    }

    @Test fun simultaneousRefusalsShareOneRotation() = runBlocking {
        val phone = Phone.signedIn()
        phone.answers { _, _ ->
            Thread.sleep(100)
            reply(200, session("bearer-2"), "nessie_refresh=cred-2")
        }
        // The first caller leaves at once. The rotation it started belongs to everybody.
        val leaving = launch(Dispatchers.Default, CoroutineStart.UNDISPATCHED) { phone.core.renew("bearer-1") }
        leaving.cancel()
        val bearers = List(12) { async(Dispatchers.Default) { phone.core.renew("bearer-1") } }.awaitAll()
        assertTrue(bearers.all { it == "bearer-2" })
        assertEquals(1, phone.requests.size)
        assertEquals("A newer bearer needs no request", "bearer-2", phone.core.renew("bearer-1"))
        assertEquals(1, phone.requests.size)
    }

    @Test fun aRefusedCredentialIsForgottenAndTheAppIsTold() = runBlocking {
        val phone = Phone.signedIn()
        phone.answers { _, _ -> refusal(401, "REFRESH_INVALID", "nessie_refresh=; Max-Age=0") }
        assertNull(phone.core.renew("bearer-1"))
        assertTrue(phone.store.held.isEmpty())
        assertEquals(listOf<SessionOutcome>(SessionOutcome.SignedOut("REFRESH_INVALID")), phone.events)
        assertEquals(SessionOutcome.SignedOut(null), phone.core.restore(null))
        assertEquals(1, phone.requests.size)
    }

    @Test fun aPassingFailureKeepsTheCredential() = runBlocking {
        val phone = Phone.signedIn()
        phone.answers { _, _ -> refusal(503, "SSO_REFRESH_UNAVAILABLE") }
        assertEquals(SessionOutcome.Unavailable(503, null), phone.core.restore(null))
        assertEquals(mapOf(original to "cred-1"), phone.store.held)
        // The server rotates first and can still fail afterwards.
        phone.answers { _, _ -> refusal(503, "UOA_UNAVAILABLE", "nessie_refresh=cred-2") }
        assertEquals(SessionOutcome.Unavailable(503, null), phone.core.restore(null))
        assertEquals(mapOf(original to "cred-2"), phone.store.held)
        phone.answers { _, _ -> refusal(403, "SSO_TEAM_REAUTH_REQUIRED", "nessie_refresh=cred-3") }
        assertEquals(SessionOutcome.Reauthorise("SSO_TEAM_REAUTH_REQUIRED", null), phone.core.restore(null))
        assertEquals(mapOf(original to "cred-3"), phone.store.held)
    }

    @Test fun aLimitedSlotIsNotTriedEarly() = runBlocking {
        val phone = Phone.signedIn()
        phone.answers { _, count ->
            if (count == 1) refusal(429, "RATE_LIMITED", retryAfter = "30")
            else reply(200, session("bearer-2"), "nessie_refresh=cred-2")
        }
        assertEquals(SessionOutcome.Unavailable(429, 30), phone.core.restore(null))
        phone.time += 10_000
        assertEquals(SessionOutcome.Unavailable(429, 20), phone.core.restore(null))
        assertEquals(1, phone.requests.size)
        phone.time += 21_000
        assertEquals("bearer-2", phone.core.restore(null).session?.token)
    }

    @Test fun aLostAnswerIsAskedForAgainWithTheSameCredential() = runBlocking {
        val phone = Phone.signedIn()
        phone.answers { _, count ->
            when (count) {
                1 -> throw TransportFailure(sent = true)
                2 -> reply(502)
                else -> reply(200, session("bearer-2"), "nessie_refresh=cred-2")
            }
        }
        assertEquals("bearer-2", phone.core.renew("bearer-1"))
        assertEquals(List(3) { "nessie_refresh=cred-1" }, phone.requests.map { it.header("Cookie") })
        phone.answers { _, _ -> throw TransportFailure(sent = true) }
        assertEquals(SessionOutcome.offline, phone.core.restore(null))
        assertEquals(3, phone.requests.size)
        phone.answers { _, _ -> throw TransportFailure(sent = false) }
        assertEquals(SessionOutcome.offline, phone.core.restore(null))
        assertEquals(1, phone.requests.size)
        assertEquals(mapOf(original to "cred-2"), phone.store.held)
    }

    @Test fun aBearerIsWithheldWhileItsCredentialIsNotStored() = runBlocking {
        val phone = Phone.signedIn()
        phone.store.refusesWrites = true
        phone.answers { _, count -> reply(200, session("bearer-${count + 1}"), "nessie_refresh=cred-${count + 1}") }
        assertNull(phone.core.renew("bearer-1"))
        assertEquals(SessionOutcome.offline, phone.core.restore(null))
        assertEquals(1, phone.requests.size)
        phone.store.refusesWrites = false
        assertEquals("bearer-3", phone.core.renew("bearer-1"))
        assertEquals("nessie_refresh=cred-2", phone.requests[1].header("Cookie"))
    }

    @Test fun signingOutOfflineStillForgetsTheCredential() = runBlocking {
        val phone = Phone.signedIn()
        phone.answers { _, _ -> throw TransportFailure(sent = false) }
        phone.core.signOut(original)
        assertTrue(phone.store.held.isEmpty())
        assertEquals("The credential goes first", "remove original", phone.journal.first())
        val request = phone.requests.single()
        assertEquals("DELETE", request.method)
        assertEquals("nessie_refresh=cred-1", request.header("Cookie"))
        assertEquals("Bearer bearer-1", request.header("Authorization"))
        assertNull(phone.core.renew("bearer-1"))
        assertNotEquals(null, phone.core.bearers.generation("bearer-1"))
    }

    @Test fun signingOutOpensNoOtherAccount() = runBlocking {
        val second = slot("00000000000000ab")
        val phone = Phone(original to "cred-0", second to "cred-b").apply { store.last = second }
        phone.answers { _, _ -> reply(204) }
        phone.core.signOut(second)
        assertEquals(SessionOutcome.SignedOut(null), phone.core.restore(null))
        assertEquals(mapOf(original to "cred-0"), phone.store.held)
    }

    @Test fun outcomesReachJavaScriptAsTheContractNamesThem() {
        val offline = JSONObject(SessionOutcome.offline.json())
        assertEquals("unavailable", offline.get("kind"))
        assertTrue(offline.isNull("status") && offline.has("status"))
        assertFalse(offline.has("retryAfterSeconds"))
        val moved = JSONObject(SessionOutcome.Reauthorise("INTERACTION_REQUIRED", TeamTarget("org", "team")).json())
        assertEquals("org team", "${moved.get("organizationId")} ${moved.get("teamId")}")
    }
}
