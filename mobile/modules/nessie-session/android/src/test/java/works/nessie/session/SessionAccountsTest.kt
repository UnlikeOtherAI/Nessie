package works.nessie.session

import kotlinx.coroutines.runBlocking
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class SessionAccountsTest {
    private val original = AccountSlot.original
    private val red = TeamTarget("org-red", "red")
    private val blue = TeamTarget("org-blue", "blue")
    private fun code(target: TeamTarget? = null) =
        CodeExchange("uoa", "code", "verifier", "https://app.test/back", "cs", "midnight", target,
            if (target == null) "org-red" else null)

    @Test fun anAddedAccountTakesASlotNobodyUses() = runBlocking {
        val phone = Phone.signedIn()
        phone.answers { request, _ ->
            val name = request.header("x-nessie-account-slot")
            reply(200, session("bearer-b", user = "ben"), "nessie_refresh_$name=cred-b")
        }
        val ben = requireNotNull(phone.core.exchange(code(), addAccount = true).session).slot
        assertNotEquals(original, ben)
        assertEquals(mapOf(original to "cred-1", ben to "cred-b"), phone.store.held)
        val sent = phone.requests.single()
        assertNull(sent.header("Cookie"))
        assertNull(sent.header("Authorization"))
        assertEquals("cs", sent.sent().get("locale"))
        assertEquals("midnight", sent.sent().get("theme"))
        assertEquals("org-red", sent.sent().get("organizationId"))
        // The first account's bearer belongs to nobody now in use.
        assertNull(phone.core.renew("bearer-1"))

        phone.answers { _, _ ->
            reply(200, JSONObject().put("data", JSONObject().put("accounts",
                JSONArray().put(JSONObject().put("slot", JSONObject.NULL)))), "${ben.cookie}=; Max-Age=0")
        }
        assertEquals("[{\"slot\":null}]", phone.core.accounts())
        assertEquals("nessie_refresh=cred-1; ${ben.cookie}=cred-b", phone.requests.single().header("Cookie"))
        assertEquals(mapOf(original to "cred-1"), phone.store.held)
        assertEquals(listOf<SessionOutcome>(SessionOutcome.SignedOut(null)), phone.events)
    }

    @Test fun theLanguageIsSavedWithOneRenewal() = runBlocking {
        val phone = Phone.signedIn()
        val before = phone.core.current?.generation
        phone.answers { _, _ -> reply(200, session("bearer-2"), "nessie_refresh=cred-2") }
        val saved = requireNotNull(phone.core.saveLocale("cs").session)
        assertEquals("bearer-2", saved.token)
        assertEquals(before, saved.generation)
        assertEquals("cs", phone.requests.single().sent().get("locale"))
        assertEquals(mapOf(original to "cred-2"), phone.store.held)
        // Only the request of the choice names a language.
        phone.core.restore(null)
        assertFalse(phone.requests.last().sent().has("locale"))
        assertEquals(SessionOutcome.SignedOut(null), Phone().core.saveLocale("cs"))
    }

    @Test fun aRefusedSignInLeavesTheOthersAlone() = runBlocking {
        val phone = Phone.signedIn()
        phone.answers { _, _ -> refusal(401, "EXTERNAL_AUTH_FAILED") }
        assertEquals(SessionOutcome.Refused("EXTERNAL_AUTH_FAILED"), phone.core.exchange(code(), addAccount = true))
        assertEquals(mapOf(original to "cred-1"), phone.store.held)
        val fresh = Phone()
        fresh.answers { _, _ -> refusal(401, "TOKEN_INVALID") }
        val input = BootstrapInput("token", "Ada", "a@b.test", "password")
        assertEquals(SessionOutcome.SignedOut("TOKEN_INVALID"), fresh.core.bootstrap(input))
        fresh.answers { _, _ -> reply(201, session("bearer-1"), "nessie_refresh=cred-1") }
        assertEquals(original, fresh.core.bootstrap(input).session?.slot)
    }

    @Test fun aPasswordSignsBackInToAnInstallationWithItsOwnAccounts() = runBlocking {
        val phone = Phone()
        val input = PasswordInput("a@b.test", "password")
        phone.answers { _, _ -> refusal(401, "INVALID_CREDENTIALS") }
        assertEquals(SessionOutcome.SignedOut("INVALID_CREDENTIALS"), phone.core.signInWithPassword(input, false))
        assertTrue(phone.store.held.isEmpty())
        phone.answers { _, _ -> reply(200, session("bearer-1"), "nessie_refresh=cred-1") }
        assertEquals(original, phone.core.signInWithPassword(input, false).session?.slot)
        val request = phone.requests.last()
        assertEquals("/api/auth/session", request.url.encodedPath)
        assertEquals("a@b.test", request.sent().get("email"))
        assertEquals("password", request.sent().get("password"))
        assertEquals(2, request.sent().length())
        assertEquals(mapOf(original to "cred-1"), phone.store.held)
    }

    @Test fun aCodeFromAnotherDeviceSignsIn() = runBlocking {
        val phone = Phone()
        phone.answers { _, _ -> refusal(401, "LOGIN_CODE_INVALID") }
        assertEquals(SessionOutcome.SignedOut("LOGIN_CODE_INVALID"), phone.core.redeemCode("spent"))
        assertTrue(phone.store.held.isEmpty())
        phone.answers { _, _ -> reply(200, session("bearer-1"), "nessie_refresh=cred-1") }
        assertEquals(original, phone.core.redeemCode("code").session?.slot)
        assertEquals("/api/auth/debug-login/redeem", phone.requests.last().url.encodedPath)
        assertEquals("code", phone.requests.last().sent().get("token"))
        assertEquals(mapOf(original to "cred-1"), phone.store.held)
    }

    @Test fun aSeventhAccountIsRefusedBeforeItsCodeIsSpent() = runBlocking {
        val accounts = (1..6).map { slot("000000000000000$it") to "cred-$it" }.toTypedArray()
        val phone = Phone(*accounts)
        assertEquals(SessionOutcome.Refused("ACCOUNT_LIMIT_REACHED"), phone.core.exchange(code(), addAccount = false))
        assertTrue(phone.requests.isEmpty())
    }

    @Test fun aProofForAnotherTeamLeavesTheOldSessionIntact() = runBlocking {
        val phone = Phone.signedIn()
        phone.answers { request, _ ->
            when {
                request.url.encodedPath == "/api/auth/refresh" ->
                    reply(200, session("bearer-2"), "nessie_refresh=cred-2")
                request.method == "DELETE" -> reply(204, JSONObject(), "nessie_refresh=; Max-Age=0")
                else -> reply(200, session("bearer-x", team = "green"), "nessie_refresh=cred-x")
            }
        }
        assertEquals(SessionOutcome.Refused("TEAM_TARGET_MISMATCH"), phone.core.exchange(code(blue), false))
        assertEquals(mapOf(original to "cred-2"), phone.store.held)
        assertEquals("bearer-2", phone.core.current?.token)
        assertEquals(red, phone.core.current?.team)
        val (_, exchange, revocation) = phone.requests
        assertEquals("Bearer bearer-2", exchange.header("Authorization"))
        assertFalse(exchange.sent().has("locale"))
        assertEquals("midnight", exchange.sent().get("theme"))
        assertFalse(exchange.sent().has("teamSession"))
        assertEquals("nessie_refresh=cred-x", revocation.header("Cookie"))
        assertEquals("Bearer bearer-x", revocation.header("Authorization"))
    }

    @Test fun theProviderOpensAnotherTeamWithoutTheBrowser() = runBlocking {
        val phone = Phone.signedIn()
        phone.answers { _, _ -> refusal(403, "INTERACTION_REQUIRED") }
        assertEquals(SessionOutcome.Reauthorise("INTERACTION_REQUIRED", blue),
            phone.core.switchTeam(TeamChoice.Uoa(blue)))
        assertEquals(mapOf(original to "cred-1"), phone.store.held)
        phone.answers { _, _ -> reply(200, session("bearer-2", team = "blue"), "nessie_refresh=cred-2") }
        assertEquals(blue, phone.core.switchTeam(TeamChoice.Uoa(blue)).session?.team)
        assertEquals(true, phone.requests.single().sent().get("teamSession"))
        assertEquals(mapOf(original to "cred-2"), phone.store.held)
    }

    @Test fun theProvidersOwnTeamIsReachedByRotation() = runBlocking {
        val phone = Phone.signedIn()
        phone.answers { request, _ ->
            if (request.url.encodedPath == "/api/auth/session") refusal(409, "TEAM_SESSION_OWN_TEAM")
            else reply(200, session("bearer-2", team = "blue"), "nessie_refresh=cred-2")
        }
        assertEquals("bearer-2", phone.core.switchTeam(TeamChoice.Uoa(blue)).session?.token)
        assertEquals("/api/auth/uoa/team", phone.requests.last().url.encodedPath)
        phone.answers { request, _ ->
            if (request.url.encodedPath == "/api/auth/session") refusal(409, "TEAM_SESSION_OWN_TEAM")
            else refusal(401, "TEAM_SWITCH_REAUTH_REQUIRED", "nessie_refresh=; Max-Age=0")
        }
        assertEquals(SessionOutcome.SignedOut("TEAM_SWITCH_REAUTH_REQUIRED"),
            phone.core.switchTeam(TeamChoice.Uoa(red)))
        assertTrue(phone.store.held.isEmpty())
    }

    @Test fun aLocalSwitchRenewsAnExpiredBearerOnce() = runBlocking {
        val phone = Phone.signedIn()
        phone.answers { request, count ->
            when {
                request.url.encodedPath == "/api/auth/refresh" ->
                    reply(200, session("bearer-2"), "nessie_refresh=cred-2")
                count == 1 -> refusal(401, "TOKEN_EXPIRED")
                else -> reply(200, session("bearer-3", team = "blue"))
            }
        }
        val choice = TeamChoice.Local("org-blue", "project", "blue")
        assertEquals("blue", phone.core.switchTeam(choice).session?.scope?.team)
        assertEquals(mapOf(original to "cred-2"), phone.store.held)
        assertEquals(listOf("Bearer bearer-1", null, "Bearer bearer-2"),
            phone.requests.map { it.header("Authorization") })
        phone.answers { _, _ -> refusal(403, "NOT_A_MEMBER") }
        assertEquals(SessionOutcome.Refused("NOT_A_MEMBER"), phone.core.switchTeam(choice))
    }
}
