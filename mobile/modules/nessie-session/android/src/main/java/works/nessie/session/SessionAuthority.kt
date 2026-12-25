package works.nessie.session

import android.annotation.SuppressLint
import android.content.Context
import android.os.SystemClock
import android.util.Log
import kotlinx.coroutines.delay
import works.nessie.chat.PageSessionAuthority

/** One for the whole app: JavaScript, Compose pages and a reloaded bridge share its bearer. */
object SessionAuthority : PageSessionAuthority {
    // The application context, which lives as long as this object.
    @SuppressLint("StaticFieldLeak")
    @Volatile private var application: Context? = null

    internal val core by lazy {
        SessionCore(OkHttpSessionTransport(), Device) { origins ->
            KeystoreCredentialStore(application ?: throw SessionFailure("NOT_CONFIGURED"), origins)
        }
    }

    /** What JavaScript may keep in secure storage. It has no way to a credential. */
    internal val secrets by lazy {
        SecretKeep(System::currentTimeMillis) {
            val origins = core.bearers.origins ?: throw SessionFailure("NOT_CONFIGURED")
            KeystoreSecretStore(application ?: throw SessionFailure("NOT_CONFIGURED"), origins)
        }
    }

    internal fun attach(context: Context) { application = context.applicationContext }

    /** True when this session issued the bearer, now or before its last renewal. */
    override fun issued(bearer: String): Boolean = core.bearers.generation(bearer) != null

    /** A newer bearer for the same person and team, or null. Simultaneous refusals share one rotation. */
    override suspend fun renew(rejected: String): String? = core.renew(rejected)

    private object Device : SessionHost {
        override fun now() = SystemClock.elapsedRealtime()
        override suspend fun pause(millis: Long) = delay(millis)
        override fun note(sentence: String) { Log.w("NessieSession", sentence) }
    }
}
