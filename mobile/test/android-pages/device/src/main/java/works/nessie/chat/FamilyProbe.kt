package works.nessie.chat

import android.content.Intent
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull

/**
 * The whole Nessie Family app as it ships (`FamilyApp`: sign-in, the tab bar or the side column,
 * every screen), against the example server the iOS walk uses
 * (mobile/test/family-native/server.mjs) or a running Nessie. Start it with
 * `--es familyOrigin http://127.0.0.1:<port>` after `adb reverse tcp:<port> tcp:<port>`.
 * `--es familyCredential <stored sign-in>` starts it signed in (`POST /__credential?person=tom`),
 * and `--es path /family/lists` opens an address first.
 */
class FamilyProbe : ComponentActivity() {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private var host: FamilyHost? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        val endpoint = (intent.getStringExtra("familyOrigin") ?: "http://127.0.0.1:6533").toHttpUrlOrNull()
        if (endpoint == null) {
            finish()
            return
        }
        // The stored sign-in lives for this launch only: a walk never reads or writes the Keystore.
        val store = FamilyCredentialStore.memory(intent.getStringExtra("familyCredential")?.takeIf { it.isNotEmpty() })
        val made = FamilyHost(this, endpoint, scope, store) { page -> browse(page) }
        made.link = intent.getStringExtra("path")?.takeIf { it.isNotEmpty() }
        host = made
        made.account.start()
        setContent { FamilyApp(made) }
    }

    /** The browser hands the sign-in, or a consent, back to the app by its own address. */
    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        intent.data?.let { host?.returned(it) }
    }

    override fun onResume() {
        super.onResume()
        host?.resumed()
    }

    override fun onDestroy() {
        scope.cancel()
        host?.retire()
        super.onDestroy()
    }
}
