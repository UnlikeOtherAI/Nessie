package works.nessie.session

import android.content.Context
import works.nessie.chat.SealedValues

private fun sealed(context: Context, file: String, alias: String, origins: SessionOrigins) =
    SealedValues(context, file, alias, place = origins.key, failure = ::SessionFailure)

/** One sealed value for each account of one API origin. */
internal class KeystoreCredentialStore(context: Context, origins: SessionOrigins) : CredentialStore {
    private val values = sealed(context, "nessie-session", "works.nessie.session", origins)

    override fun read(slot: AccountSlot): String? = values.read(slot.key)

    override fun write(credential: String, slot: AccountSlot) = values.write(credential, slot.key)

    override fun remove(slot: AccountSlot) = values.remove(slot.key)

    override fun slots(): Set<AccountSlot> = values.keys().mapNotNull(AccountSlot::fromKey).toSet()

    override fun lastUsed(): AccountSlot? = values.plain(LAST_USED)?.let(AccountSlot::fromKey)

    override fun setLastUsed(slot: AccountSlot) = values.writePlain(slot.key, LAST_USED)

    private companion object {
        const val LAST_USED = "last"
    }
}

/** The secrets of [SecretKeep], in a file and under a key of their own. No name leads from here to a credential. */
internal class KeystoreSecretStore(context: Context, origins: SessionOrigins) : SecretStore {
    private val values = sealed(context, "nessie-secret-keep", "works.nessie.secret-keep", origins)

    override fun read(name: SecretName): String? = values.read(name.key)
    override fun write(secret: String, name: SecretName) = values.write(secret, name.key)
    override fun remove(name: SecretName) = values.remove(name.key)
}
