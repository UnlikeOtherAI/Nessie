package expo.modules.nessiekelpie

import android.app.Service
import android.content.Intent
import android.os.*
import androidx.webkit.WebViewFeature
import com.kelpie.browser.KelpieBrowserSession
import com.kelpie.browser.KelpieEnvironment
import kotlinx.coroutines.*
import org.json.JSONObject

/** Private app process. A person change never reuses another person's SDK globals or WebView. */
class KelpieBrowserService : Service() {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private var parent: Messenger? = null
    private var nonce: String? = null
    private var provider: KelpieSession? = null
    private var presentation: ((Boolean) -> Unit)? = null
    private var presentationDeadline: Job? = null
    internal var activity: KelpieBrowserActivity? = null
    internal var browser: KelpieBrowserSession? = null
    private var closing = false
    private val handler = Handler(Looper.getMainLooper())
    private val messenger = Messenger(object : Handler(Looper.getMainLooper()) {
        override fun handleMessage(message: Message) {
            if (message.sendingUid != applicationInfo.uid) return
            if (message.what == 4) { close(); return }
            if (message.what != 1 || closing) return
            val reply = message.replyTo ?: return
            if (parent == null) {
                parent = reply
                reply.binder.linkToDeath({ handler.post { close() } }, 0)
            }
            val text = message.data.getString("message") ?: return
            if (text.toByteArray().size > 24_576) return
            // Main-thread generation fences allow revocation to interrupt a suspended verification.
            scope.launch { receive(text) }
        }
    })

    override fun onBind(intent: Intent): IBinder { current = this; return messenger.binder }

    private suspend fun receive(text: String) {
        var id: String? = null
        try {
            val value = JSONObject(text)
            id = value.getString("requestId")
            java.util.UUID.fromString(id)
            val supplied = value.getString("nonce")
            java.util.UUID.fromString(supplied)
            if (nonce == null) nonce = supplied
            require(supplied == nonce && value.getString("type") == "nessie:kelpie" && value.getInt("protocolVersion") == 1)
            val base = setOf("type", "protocolVersion", "nonce", "requestId", "action")
            when (value.getString("action")) {
                "openLocal" -> {
                    require(value.keys().asSequence().toSet() == base + "profile")
                    val profile = value.getJSONObject("profile")
                    require(profile.keys().asSequence().toSet() == setOf("subject", "session"))
                    val subject = profile.opt("subject") as? String ?: error("Invalid local subject")
                    val binding = profile.opt("session") as? String ?: error("Invalid local binding")
                    require(subject.isNotEmpty() && subject.toByteArray().size <= 256)
                    require(binding.length == 64 && binding.all { it in '0'..'9' || it in 'a'..'f' })
                    openLocal(subject, binding, id)
                }
                "open", "session", "authorize" -> {
                    require(value.keys().asSequence().toSet() == base + "grant")
                    val grant = KelpieGrant.decode(value.getJSONObject("grant"))
                    if (value.getString("action") == "session") {
                        (provider ?: error("No browser session")).accept(grant, id)
                        result(id, true)
                    } else if (value.getString("action") == "authorize") {
                        (provider ?: error("No browser session")).accept(grant, null)
                        result(id, true)
                    } else { open(grant, id) }
                }
                "reject" -> {
                    require(value.keys().asSequence().toSet() == base + "status")
                    val status = value.getInt("status")
                    require(status in 400..599)
                    provider?.reject(id, status)
                    result(id, true)
                }
                "deauthorize" -> {
                    require(value.keys().asSequence().toSet() == base)
                    provider?.deauthorize()
                    result(id, true)
                }
                "retire" -> {
                    require(value.keys().asSequence().toSet() == base)
                    result(id, true)
                    close()
                }
                else -> error("Unknown browser action")
            }
        } catch (_: Exception) { id?.let { result(it, false) } }
    }

    private suspend fun open(grant: KelpieGrant, id: String) {
        val existing = provider
        if (existing != null) {
            // A host must retire this process before selecting a different person.
            require(existing.subject == grant.subject)
            existing.accept(grant, null)
        } else {
            val candidate = KelpieSession(grant, ::requestHost)
            provider = candidate
            try {
                candidate.verifyOwner()
                check(!closing)
                check(WebViewFeature.isFeatureSupported(WebViewFeature.MULTI_PROFILE)) { "WebView multi-profile unavailable" }
                KelpieEnvironment.configureProfile(KelpieGrant.ISSUER, grant.subject)
            } catch (error: Exception) {
                candidate.retire()
                provider = null
                throw error
            }
        }
        present(id)
    }

    private fun openLocal(subject: String, binding: String, id: String) {
        val existing = provider
        if (existing != null) {
            require(existing.subject == subject && existing.localBinding == binding)
        } else {
            check(WebViewFeature.isFeatureSupported(WebViewFeature.MULTI_PROFILE)) { "WebView multi-profile unavailable" }
            KelpieEnvironment.configureProfile(KelpieGrant.ISSUER, subject)
            provider = KelpieSession(subject, binding, ::requestHost)
        }
        present(id)
    }

    private fun requestHost(action: String, request: String, session: String) {
        handler.post {
            if (closing) return@post
            if (action == "signIn" || action == "signOut") activity?.returnToNessie()
            send(3, JSONObject().put("protocolVersion", 1).put("nonce", nonce)
                .put("requestId", request).put("session", session).put("action", action).toString())
        }
    }

    private fun present(id: String) {
        presentationDeadline?.cancel()
        presentation?.invoke(false)
        presentation = { ok ->
            if (ok) browser?.let { current ->
                send(3, JSONObject().put("protocolVersion", 1).put("nonce", nonce)
                    .put("requestId", id).put("session", provider?.sessionID).put("action", "connection")
                    .put("installationId", current.connectionInstallationId).toString())
            }
            result(id, ok)
        }
        startActivity(Intent(this, KelpieBrowserActivity::class.java)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_REORDER_TO_FRONT))
        activity?.takeIf { it.hasWindowFocus() }?.let { presented() }
        presentationDeadline = scope.launch {
            delay(15_000)
            presentation?.let { pending -> presentation = null; pending(false); close() }
        }
    }

    internal fun attach(owner: KelpieBrowserActivity): KelpieBrowserSession? {
        if (closing) return null
        val session = provider ?: return null
        activity = owner
        return browser ?: KelpieBrowserSession(owner, localControlEnabled = false, uoaSession = session, profileSubject = session.subject).also { browser = it }
    }

    internal fun presented() {
        presentationDeadline?.cancel()
        presentationDeadline = null
        presentation?.let { presentation = null; it(true) }
    }

    internal fun close() {
        if (closing) return
        closing = true
        presentationDeadline?.cancel()
        provider?.retire()
        presentation?.let { presentation = null; it(false) }
        browser?.close()
        browser = null
        activity?.finish()
        activity = null
        stopSelf()
        // This service owns :kelpie; terminating it also discards every SDK singleton.
        handler.postDelayed({ android.os.Process.killProcess(android.os.Process.myPid()) }, 2_000)
    }

    private fun result(id: String, ok: Boolean) {
        send(2, JSONObject().put("requestId", id).put("ok", ok).toString())
    }

    private fun send(code: Int, text: String) {
        try { parent?.send(Message.obtain(null, code).apply { data = Bundle().apply { putString("message", text) } }) }
        catch (_: RemoteException) { close() }
    }

    override fun onDestroy() { close(); scope.cancel(); current = null; super.onDestroy() }

    companion object { internal var current: KelpieBrowserService? = null }
}
