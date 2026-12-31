package works.nessie.chat

import android.content.Context
import android.content.SharedPreferences
import android.os.Build
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyPermanentlyInvalidatedException
import android.security.keystore.KeyProperties
import android.util.Base64
import java.io.IOException
import java.security.GeneralSecurityException
import java.security.KeyStore
import java.security.UnrecoverableKeyException
import javax.crypto.AEADBadTagException
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * Values of one place, such as an API origin, in one preferences file, encrypted with a key that never leaves the
 * Android Keystore. A backup restored to another phone, or a key the system dropped, leaves values nobody can
 * read: they count as absent and are removed. Any other failure is reported, so a passing fault never looks like
 * an empty store: [failure] makes it, from `CREDENTIAL_UNREADABLE` or `CREDENTIAL_NOT_STORED` and its cause.
 */
class SealedValues(
    context: Context, file: String, private val alias: String, place: String,
    private val failure: (code: String, cause: Throwable?) -> Exception,
) {
    private val saved: SharedPreferences = context.getSharedPreferences(file, Context.MODE_PRIVATE)
    private val prefix = "$place#"

    fun read(key: String): String? {
        val sealed = plain(key) ?: return null
        val text = guarded("CREDENTIAL_UNREADABLE") {
            try {
                sealingKey()?.let { open(sealed, it, key) }
            } catch (_: UnrecoverableKeyException) {
                null
            } catch (_: KeyPermanentlyInvalidatedException) {
                null
            } catch (_: AEADBadTagException) {
                null
            } catch (error: GeneralSecurityException) {
                if (isPermanent(error)) null else throw error
            }
        }
        if (text == null) remove(key)
        return text
    }

    fun write(text: String, key: String) {
        val sealed = guarded("CREDENTIAL_NOT_STORED") {
            try {
                seal(text, writableKey(), key)
            } catch (error: GeneralSecurityException) {
                if (error !is KeyPermanentlyInvalidatedException && !isPermanent(error)) throw error
                // Whatever the key sealed is lost already, and only a new one can seal anything again.
                keyStore().deleteEntry(alias)
                seal(text, writableKey(), key)
            }
        }
        writePlain(sealed, key)
    }

    fun remove(key: String) = commit(saved.edit().remove(prefix + key))

    /** The keys that hold a value. */
    fun keys(): List<String> = saved.all.keys.filter { it.startsWith(prefix) }.map { it.removePrefix(prefix) }

    /** For what is no secret. */
    fun plain(key: String): String? = saved.getString(prefix + key, null)
    fun writePlain(text: String, key: String) = commit(saved.edit().putString(prefix + key, text))

    /** Returns only after the value is on disk. */
    private fun commit(edit: SharedPreferences.Editor) {
        if (!edit.commit()) throw failure("CREDENTIAL_NOT_STORED", null)
    }

    /** The value is bound to its place, so one cannot be moved to stand for another. */
    private fun seal(text: String, sealing: SecretKey, key: String): String {
        val cipher = Cipher.getInstance(TRANSFORMATION)
        cipher.init(Cipher.ENCRYPT_MODE, sealing)
        cipher.updateAAD((prefix + key).toByteArray())
        val sealed = cipher.iv + cipher.doFinal(text.toByteArray())
        return Base64.encodeToString(sealed, Base64.NO_WRAP)
    }

    private fun open(sealed: String, sealing: SecretKey, key: String): String {
        val bytes = Base64.decode(sealed, Base64.NO_WRAP)
        if (bytes.size <= IV_BYTES) throw AEADBadTagException()
        val cipher = Cipher.getInstance(TRANSFORMATION)
        cipher.init(Cipher.DECRYPT_MODE, sealing, GCMParameterSpec(TAG_BITS, bytes, 0, IV_BYTES))
        cipher.updateAAD((prefix + key).toByteArray())
        return String(cipher.doFinal(bytes, IV_BYTES, bytes.size - IV_BYTES))
    }

    private fun keyStore() = KeyStore.getInstance(PROVIDER).apply { load(null) }

    private fun sealingKey(): SecretKey? = keyStore().getKey(alias, null) as? SecretKey

    private fun writableKey(): SecretKey {
        val held = try {
            sealingKey()
        } catch (_: UnrecoverableKeyException) {
            keyStore().deleteEntry(alias)
            null
        }
        return held ?: KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, PROVIDER).apply {
            init(KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).setKeySize(256).build())
        }.generateKey()
    }

    /** A key the phone can no longer load, which happens after some system updates. Android 13 can tell. */
    private fun isPermanent(error: Throwable): Boolean =
        Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU && generateSequence(error) { it.cause }
            .filterIsInstance<android.security.KeyStoreException>().any { !it.isTransientFailure }

    /** The Keystore reports a broken service as an unchecked `ProviderException`. */
    private fun <T> guarded(code: String, work: () -> T): T = try {
        work()
    } catch (error: GeneralSecurityException) {
        throw failure(code, error)
    } catch (error: IOException) {
        throw failure(code, error)
    } catch (error: java.security.ProviderException) {
        throw failure(code, error)
    } catch (error: IllegalArgumentException) {
        throw failure(code, error)
    }

    private companion object {
        const val PROVIDER = "AndroidKeyStore"
        const val TRANSFORMATION = "AES/GCM/NoPadding"
        const val IV_BYTES = 12
        const val TAG_BITS = 128
    }
}
