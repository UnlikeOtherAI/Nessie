package expo.modules.nessiekelpie

import android.app.Service
import android.content.Intent
import android.os.*
import com.kelpie.browser.KelpieBrowserSession
import com.kelpie.browser.KelpieEnvironment
import kotlinx.coroutines.*
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import org.json.JSONObject

/** Private app process. A person change never reuses another person's SDK globals or WebView. */
class KelpieBrowserService : Service() {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private val serial = Mutex()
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
            scope.launch { serial.withLock { receive(text) } }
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
                "open", "session" -> {
                    require(value.keys().asSequence().toSet() == base + "grant")
                    val grant = KelpieGrant.decode(value.getJSONObject("grant"))
                    if (value.getString("action") == "session") {
                        (provider ?: error("No browser session")).accept(grant, id)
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
            require(existing.grant.subject == grant.subject)
            existing.accept(grant, null)
        } else {
            val candidate = KelpieSession(grant) { action, request, session ->
                handler.post {
                    if (closing) return@post
                    if (action == "signIn" || action == "signOut") activity?.returnToNessie()
                    send(3, JSONObject().put("protocolVersion", 1).put("nonce", nonce)
                        .put("requestId", request).put("session", session).put("action", action).toString())
                }
            }
            provider = candidate
            try {
                candidate.verifyOwner()
                check(!closing)
                KelpieEnvironment.configureProfile(KelpieGrant.ISSUER, grant.subject)
            } catch (error: Exception) {
                candidate.retire()
                provider = null
                throw error
            }
        }
        presentationDeadline?.cancel()
        presentation?.invoke(false)
        presentation = { ok -> result(id, ok) }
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
        return browser ?: KelpieBrowserSession(owner, localControlEnabled = false, uoaSession = session).also { browser = it }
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
