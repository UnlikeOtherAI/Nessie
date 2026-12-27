package expo.modules.nessiekelpie

import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.ServiceConnection
import android.os.*
import android.webkit.WebView
import expo.modules.kotlin.Promise
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import kotlinx.coroutines.*
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import org.json.JSONObject
import java.util.UUID

class NessieKelpieModule : Module() {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private val lifecycle = Mutex()
    private var nonce: String? = null
    private var epoch = 0
    private var connection: Connection? = null
    private val pending = mutableMapOf<String, CompletableDeferred<Boolean>>()

    override fun definition() = ModuleDefinition {
        Name("NessieKelpie")
        Events("onHostRequest")
        AsyncFunction("prepare") { promise: Promise ->
            run(promise) {
                lifecycle.withLock {
                    retire()
                    if (!supported()) null else {
                        nonce = UUID.randomUUID().toString()
                        mapOf("protocolVersion" to 1, "nonce" to nonce, "localBrowser" to true)
                    }
                }
            }
        }
        AsyncFunction("receive") { text: String, promise: Promise ->
            run(promise) {
                require(text.toByteArray().size <= 24_576)
                val value = JSONObject(text)
                val expected = nonce ?: error("No main document")
                require(value.getString("nonce") == expected)
                val attempt = epoch
                val id = value.getString("requestId")
                UUID.fromString(id)
                if (value.getString("action") == "retire") { retire(keepNonce = true); return@run null }
                require(!pending.containsKey(id))
                val remote = connect()
                require(nonce == expected && epoch == attempt)
                val response = CompletableDeferred<Boolean>()
                pending[id] = response
                try {
                    remote.send(Message.obtain(null, 1).apply {
                        data = Bundle().apply { putString("message", text) }
                        replyTo = inbox
                    })
                    check(withTimeout(20_000) { response.await() })
                } finally { pending.remove(id) }
                null
            }
        }
        AsyncFunction("retire") { promise: Promise -> run(promise) { lifecycle.withLock { retire() }; null } }
        AsyncFunction("removePageFolders") Coroutine { ->
            val context = appContext.reactContext?.applicationContext ?: error("No native context")
            withContext(Dispatchers.IO) { EarlierPage.remove(context) }
        }
        OnDestroy { scope.launch { lifecycle.withLock { retire() }; scope.cancel() } }
    }

    private fun run(promise: Promise, action: suspend () -> Any?) {
        scope.launch {
            try { promise.resolve(action()) }
            catch (_: Exception) { promise.reject("ERR_KELPIE", "Native browser unavailable", null) }
        }
    }

    private fun supported(): Boolean {
        if (Build.VERSION.SDK_INT < 28 || !android.os.Process.is64Bit()) return false
        // Inspect the installed WebView version via PackageManager/WebViewUpdateService IPC
        // without calling WebViewFeature/WebViewFactory in the main process, which would map
        // Chromium (TrichromeLibrary ~25 MB PSS / ~45 MB RSS) permanently into the main process.
        // Chromium M119 introduced MULTI_PROFILE; KelpieBrowserService re-verifies the exact
        // WebViewFeature flag inside the isolated :kelpie process before opening a session.
        val versionName = runCatching { WebView.getCurrentWebViewPackage()?.versionName }.getOrNull() ?: return false
        val major = versionName.substringBefore('.').toIntOrNull() ?: return false
        return major >= MIN_MULTI_PROFILE_WEBVIEW_MAJOR
    }

    private companion object {
        private const val MIN_MULTI_PROFILE_WEBVIEW_MAJOR = 119
    }

    private val inbox = Messenger(object : Handler(Looper.getMainLooper()) {
        override fun handleMessage(message: Message) {
            if (message.sendingUid != appContext.reactContext?.applicationInfo?.uid) return
            val text = message.data.getString("message") ?: return
            if (text.toByteArray().size > 2_048) return
            try {
                val value = JSONObject(text)
                if (message.what == 2) pending[value.getString("requestId")]?.complete(value.getBoolean("ok"))
                if (message.what == 3 && value.getString("nonce") == nonce) sendEvent("onHostRequest", mapOf("message" to text))
            } catch (_: Exception) { /* Invalid local IPC cannot alter authority. */ }
        }
    })

    private suspend fun connect(): Messenger {
        connection?.let {
            if (!it.closing) return withTimeout(10_000) { it.ready.await() }
            withTimeout(4_000) { it.closed.await() }
            if (connection === it) connection = null
        }
        val context = appContext.reactContext?.applicationContext ?: error("No native context")
        val binding = Connection(context)
        connection = binding
        if (!context.bindService(Intent(context, KelpieBrowserService::class.java), binding, Context.BIND_AUTO_CREATE)) {
            connection = null
            error("Browser process unavailable")
        }
        binding.bound = true
        return try { withTimeout(10_000) { binding.ready.await() } }
        catch (error: Exception) { binding.release(); if (connection === binding) connection = null; throw error }
    }

    private suspend fun retire(keepNonce: Boolean = false) {
        epoch += 1
        if (!keepNonce) nonce = null
        pending.values.forEach { it.complete(false) }
        pending.clear()
        val current = connection ?: return
        current.closing = true
        try {
            if (current.ready.isCompleted && !current.ready.isCancelled) current.ready.await().send(Message.obtain(null, 4))
            else current.release()
            withTimeoutOrNull(3_000) { current.closed.await() }
        } catch (_: Exception) { /* A dead browser is already retired. */ }
        finally { current.release(); if (connection === current) connection = null }
    }

    private inner class Connection(private val context: Context) : ServiceConnection {
        val ready = CompletableDeferred<Messenger>()
        val closed = CompletableDeferred<Unit>()
        var bound = false
        var closing = false
        override fun onServiceConnected(name: ComponentName, binder: IBinder) {
            if (!bound || connection !== this) return
            ready.complete(Messenger(binder))
        }
        override fun onServiceDisconnected(name: ComponentName) { disconnected() }
        override fun onBindingDied(name: ComponentName) { disconnected() }
        override fun onNullBinding(name: ComponentName) { disconnected() }
        private fun disconnected() {
            ready.cancel()
            closed.complete(Unit)
            pending.values.forEach { it.complete(false) }
            pending.clear()
            release()
            if (connection === this) connection = null
        }
        fun release() {
            if (bound) { bound = false; context.unbindService(this) }
            ready.cancel()
            closed.complete(Unit)
        }
    }
}
