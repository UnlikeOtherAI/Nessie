package works.nessie.chat

import org.junit.Assert.*
import org.junit.Test

class ExecutorConfirmRulesTest {
    private fun rules(
        promotion: Boolean = false,
        status: String = "pending",
        verifies: Boolean = true,
        method: String = "password",
        reviewable: Boolean = true,
        policyFound: Boolean = true,
        grantReady: Boolean = true,
        busy: Boolean = false,
        password: String = "",
        challenge: String = "",
        code: String = "",
        needsAuthenticator: Boolean = false,
        authenticator: String = "",
    ) = ExecutorConfirmRules(
        promotion, status, verifies, method, reviewable, policyFound, grantReady, busy, password, challenge, code,
        needsAuthenticator, authenticator,
    )

    @Test
    fun aPasswordAccountConfirmsOnlyOnceThePasswordIsTyped() {
        for (promotion in listOf(false, true)) {
            val empty = rules(promotion = promotion)
            assertTrue(empty.usesPassword)
            assertFalse(empty.sendsCode)
            assertFalse(empty.canConfirm)
            assertTrue(rules(promotion = promotion, password = "hunter2").canConfirm)
        }
    }

    @Test
    fun theFirstPressOfAnEmailedCodeAccountOnlyAsksForTheCode() {
        for (promotion in listOf(false, true)) {
            val before = rules(promotion = promotion, method = "sso_code")
            assertTrue(before.usesCode)
            assertFalse(before.usesPassword)
            assertTrue(before.sendsCode)
            assertTrue(before.canConfirm)
        }
    }

    @Test
    fun aSentCodeNeedsSixDigitsAndTheAuthenticatorWhenAsked() {
        fun sent(code: String, needs: Boolean = false, authenticator: String = "") = rules(
            promotion = true, method = "sso_code", challenge = "challenge", code = code,
            needsAuthenticator = needs, authenticator = authenticator,
        )
        assertFalse(sent("").sendsCode)
        for (code in listOf("", "12345", "1234567", "12345a")) assertFalse(sent(code).canConfirm)
        assertTrue(sent("123456").canConfirm)
        assertFalse(sent("123456", needs = true).canConfirm)
        assertTrue(sent("123456", needs = true, authenticator = "654321").canConfirm)
    }

    @Test
    fun proofThisAppCannotAskForLeavesOnlyCancelling() {
        for (promotion in listOf(false, true)) {
            val unavailable = rules(promotion = promotion, method = "unavailable", password = "hunter2")
            assertTrue(unavailable.unsupported)
            assertFalse(unavailable.canConfirm)
        }
        assertTrue(rules(verifies = false, method = "unavailable").canConfirm)
    }

    @Test
    fun anAccessChangeMustBeReadableAndAPromotionHasNoPermissionsToRead() {
        for (blocked in listOf(
            rules(verifies = false, reviewable = false),
            rules(verifies = false, policyFound = false),
            rules(verifies = false, grantReady = false),
        )) assertFalse(blocked.canConfirm)
        val promotion = rules(
            promotion = true, verifies = false, reviewable = false, policyFound = false, grantReady = false,
        )
        assertTrue(promotion.canConfirm)
    }

    @Test
    fun nothingIsConfirmedWhileBusyUnloadedOrAlreadyAnswered() {
        assertFalse(rules(verifies = false, busy = true).canConfirm)
        assertFalse(rules(verifies = false, status = "").canConfirm)
        assertFalse(rules(verifies = false, status = "confirmed").canConfirm)
    }
}
