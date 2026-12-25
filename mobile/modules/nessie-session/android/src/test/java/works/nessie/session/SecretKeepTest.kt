package works.nessie.session

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

private class MemorySecrets : SecretStore {
    val held = mutableMapOf<SecretName, String>()
    override fun read(name: SecretName) = held[name]
    override fun write(secret: String, name: SecretName) { held[name] = secret }
    override fun remove(name: SecretName) { held.remove(name) }
}

class SecretKeepTest {
    private val state = "a".repeat(64)
    private val record = "{\"codeVerifier\":\"${"v".repeat(64)}\"}"
    private val store = MemorySecrets()
    private var time = 1_000_000L
    private val keep = SecretKeep({ time }) { store }

    private fun refuses(code: String, work: () -> Unit) =
        assertEquals(code, assertThrows(SessionFailure::class.java) { work() }.code)

    @Test fun onlyKnownNamesAreKept() {
        val proof = "p".repeat(43)
        keep.keepPushKey("push-ownership-proof", proof)
        assertEquals(proof, keep.pushKey("push-ownership-proof"))
        assertNull(keep.pushKey("push-recovery-key"))

        // A credential is stored under one of these, in the other file. The pending sign-in needs its state.
        keep.startSignIn(state, record)
        val before = store.held.toMap()
        val others = listOf("original", "last", "00000000000000ab", "https://api.test#original", "", "pending-sign-in")
        for (name in others) {
            refuses("UNKNOWN_SECRET") { keep.pushKey(name) }
            refuses("UNKNOWN_SECRET") { keep.keepPushKey(name, proof) }
        }
        assertEquals(before, store.held.toMap())
        assertTrue(SecretName.entries.all { AccountSlot.fromKey(it.key) == null && it.key != "last" })
        refuses("INVALID_SECRET") { keep.keepPushKey("push-recovery-key", "short") }
        refuses("INVALID_SECRET") { keep.startSignIn("short", record) }
    }

    @Test fun aSignInIsGivenOutOnceAndOnlyForItsState() {
        keep.startSignIn(state, record)
        assertNull(keep.claimSignIn("b".repeat(64)))
        assertEquals(record, keep.claimSignIn(state))
        assertNull(keep.claimSignIn(state))
        assertTrue(store.held.isEmpty())

        keep.startSignIn(state, record)
        keep.startSignIn("c".repeat(64), record)
        assertNull(keep.claimSignIn(state))
        keep.dropSignIn(state)
        assertTrue(SecretName.PENDING_SIGN_IN in store.held)
        keep.dropSignIn("c".repeat(64))
        assertTrue(store.held.isEmpty())
    }

    @Test fun anExpiredSignInIsRefusedAndRemoved() {
        keep.startSignIn(state, record)
        time += SecretKeep.SIGN_IN_LIFETIME_MS - 1
        assertEquals(record, keep.claimSignIn(state))
        for (wait in listOf(SecretKeep.SIGN_IN_LIFETIME_MS, -1L)) {
            keep.startSignIn(state, record)
            time += wait
            assertNull(keep.claimSignIn(state))
            assertTrue(store.held.isEmpty())
        }
        store.held[SecretName.PENDING_SIGN_IN] = "not a sign-in"
        assertNull(keep.claimSignIn(state))
        assertTrue(store.held.isEmpty())
    }
}
