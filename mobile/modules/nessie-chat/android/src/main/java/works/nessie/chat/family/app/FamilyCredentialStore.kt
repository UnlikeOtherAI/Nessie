package works.nessie.chat

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * Where the app keeps the secrets that outlive a launch: the renewal credential of the person's
 * sign-in above all. They never leave this device and are never shown.
 */
internal class FamilyCredentialStore(
    val read: () -> String?,
    val write: (String) -> Unit,
    val clear: () -> Unit,
) {
    companion object {
        private const val KEY = "works.nessie.family.session"
        private const val FILE = "nessie-family-session"
        private const val CIPHER = "AES/GCM/NoPadding"

        /** A key only this installation's Android Keystore holds; a copy of the app's files cannot use it. */
        private fun key(): SecretKey {
            val keys = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
            (keys.getKey(KEY, null) as? SecretKey)?.let { return it }
            val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
            generator.init(
                KeyGenParameterSpec.Builder(KEY, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                    .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                    .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).setKeySize(256).build())
            return generator.generateKey()
        }

        private fun seal(value: String): String {
            val cipher = Cipher.getInstance(CIPHER).apply { init(Cipher.ENCRYPT_MODE, key()) }
            val sealed = cipher.doFinal(value.toByteArray(Charsets.UTF_8))
            return Base64.encodeToString(cipher.iv, Base64.NO_WRAP) + "." + Base64.encodeToString(sealed, Base64.NO_WRAP)
        }

        private fun open(stored: String): String? = runCatching {
            val (vector, sealed) = stored.split(".").map { Base64.decode(it, Base64.NO_WRAP) }
            val cipher = Cipher.getInstance(CIPHER).apply {
                init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, vector))
            }
            String(cipher.doFinal(sealed), Charsets.UTF_8)
        }.getOrNull()?.takeIf { it.isNotEmpty() }

        /**
         * One secret, sealed with the Keystore key and kept in the app's own preferences. A value
         * the key no longer opens (a restored backup, a cleared Keystore) reads as none.
         */
        fun keystore(context: Context, account: String): FamilyCredentialStore {
            val file = context.applicationContext.getSharedPreferences(FILE, Context.MODE_PRIVATE)
            return FamilyCredentialStore(
                read = { file.getString(account, null)?.let(::open) },
                write = { value ->
                    runCatching { seal(value) }.getOrNull()?.let { file.edit().putString(account, it).apply() }
                },
                clear = { file.edit().remove(account).apply() },
            )
        }

        /** Held only while the app runs: a walkthrough's own store. */
        fun memory(initial: String? = null): FamilyCredentialStore {
            var held = initial
            return FamilyCredentialStore({ held }, { held = it }, { held = null })
        }
    }
}
