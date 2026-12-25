package works.nessie.session

import org.json.JSONObject

/**
 * What JavaScript may keep in secure storage. There is no other name and no way to list one, so nothing here
 * can name, find or read a session credential.
 */
internal enum class SecretName(val key: String) {
    /** The verifier and state of a sign-in that is waiting for its browser. */
    PENDING_SIGN_IN("pending-sign-in"),
    PUSH_RECOVERY_KEY("push-recovery-key"),
    PUSH_OWNERSHIP_PROOF("push-ownership-proof");

    companion object {
        /**
         * The two secrets that prove this install to the push registry. The pending sign-in is not one of
         * them: it is given out only for its own state, and once.
         */
        fun pushKey(name: String): SecretName = entries.find { it.key == name && it != PENDING_SIGN_IN }
            ?: throw SessionFailure("UNKNOWN_SECRET")
    }
}

internal interface SecretStore {
    fun read(name: SecretName): String?
    fun write(secret: String, name: SecretName)
    fun remove(name: SecretName)
}

/**
 * Keeps what JavaScript must not hold in plain storage. One call runs at a time, so two returns of the same
 * sign-in cannot both be given its verifier.
 *
 * Nobody clears the push keys, not at sign-out and not when an account is removed. They belong to this
 * install and not to a person: signing out leaves the push token on the server as a tombstone, and the next
 * sign-in on this phone, by anybody, can register the token again only with one of the two
 * (api/src/services/device-token-registration.ts). Android clears them when the app is removed.
 */
internal class SecretKeep(private val now: () -> Long, private val store: () -> SecretStore) {
    /** Takes the place of a sign-in that never came back. */
    @Synchronized fun startSignIn(state: String, record: String) {
        requireLength(state)
        requireLength(record)
        val pending = JSONObject().put("state", state).put("record", record).put("startedAt", now())
        store().write(pending.toString(), SecretName.PENDING_SIGN_IN)
    }

    /**
     * The record of the sign-in that was started with this state, once. Another state leaves it where it is,
     * so a stray or forged return cannot end a sign-in that is still under way.
     */
    @Synchronized fun claimSignIn(state: String): String? {
        val kept = store()
        val pending = waiting(kept) ?: return null
        if (pending.string("state") != state) return null
        kept.remove(SecretName.PENDING_SIGN_IN)
        return pending.string("record")
    }

    fun dropSignIn(state: String) { claimSignIn(state) }

    @Synchronized fun pushKey(name: String): String? = store().read(SecretName.pushKey(name))

    @Synchronized fun keepPushKey(name: String, value: String) {
        val known = SecretName.pushKey(name)
        requireLength(value)
        store().write(value, known)
    }

    /** One that cannot be read, is older than its lifetime or comes from the future is removed. */
    private fun waiting(kept: SecretStore): JSONObject? {
        val pending = parse(kept.read(SecretName.PENDING_SIGN_IN) ?: return null)
        if (pending != null && now() - pending.optLong("startedAt", 0) in 0 until SIGN_IN_LIFETIME_MS) return pending
        kept.remove(SecretName.PENDING_SIGN_IN)
        return null
    }

    private fun requireLength(value: String) {
        if (value.toByteArray().size !in SHORTEST..LONGEST) throw SessionFailure("INVALID_SECRET")
    }

    companion object {
        const val SIGN_IN_LIFETIME_MS = 600_000L
        private const val SHORTEST = 32
        private const val LONGEST = 4_096
    }
}
