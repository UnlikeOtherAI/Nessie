package works.nessie.chat

import expo.modules.kotlin.Promise
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import okhttp3.Call
import okhttp3.Callback
import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import org.json.JSONObject
import org.json.JSONArray
import java.io.File
import java.io.IOException
import java.util.UUID
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException

/** Credentials and all network calls are owned by a single mounted route. */
class NessieChatModule : Module() {
    internal class Grant(val origin: HttpUrl, val scope: List<String>, var token: String) {
        val calls = mutableMapOf<String, Call>()
        /** Requests that wait for a newer bearer. One that is cancelled meanwhile is not sent again. */
        val renewing = mutableSetOf<String>()
        val activity = mutableSetOf<okhttp3.WebSocket>()
        val files = mutableListOf<File>()
    }
    internal val grants = mutableMapOf<String, Grant>()
    // Only a route identity is observable. The credential never becomes Compose state.
    internal val routes = MutableStateFlow<Map<String, PageRoute>>(emptyMap())
    internal val dictation = PageDictation { id, command ->
        sendEvent("onDictation", mapOf("id" to id, "command" to command))
    }
    private val renderer = ClientRenderer { sendEvent("onClientRender", it) }
    private val activitySockets = ActivitySocketBridge({ streaming }) { sendEvent("onSocket", it) }
    private var removeConnectionTrimmer: (() -> Unit)? = null
    private val clientDelegate = lazy {
        val dispatcher = okhttp3.Dispatcher().apply { maxRequests = 32; maxRequestsPerHost = 12 }
        OkHttpClient.Builder().dispatcher(dispatcher)
            .connectionPool(okhttp3.ConnectionPool(4, 1, TimeUnit.MINUTES))
            .followRedirects(false).followSslRedirects(false).build()
    }
    private val client by clientDelegate
    private val meetingClient by lazy { client.newBuilder().retryOnConnectionFailure(false).build() }
    /** Live connections stay open, a few for every page kept: OkHttp's five a host would leave a later one waiting. */
    private val streaming by lazy {
        val dispatcher = okhttp3.Dispatcher().apply { maxRequestsPerHost = maxRequests }
        client.newBuilder().dispatcher(dispatcher).readTimeout(0, TimeUnit.MILLISECONDS).build()
    }
    private val context get() = requireNotNull(appContext.reactContext)

    private fun trimConnections() {
        if (clientDelegate.isInitialized()) client.connectionPool.evictAll()
    }

    override fun definition() = ModuleDefinition {
        Name("NessieAndroidChat")
        Events("onDictation", "onClientRender", "onDrawing", "onShake", "onSocket")
        OnCreate {
            DrawingReader.send = { sendEvent("onDrawing", it) }
            removeConnectionTrimmer = AndroidMemoryReclaimer.registerConnectionTrimmer(::trimConnections)
        }
        Function("socketOpen") { id: String, url: String -> activitySockets.open(id, url) }
        Function("socketSend") { id: String, data: String -> activitySockets.send(id, data) }
        Function("socketClose") { id: String -> activitySockets.close(id) }
        Function("drawingConnected") { connected: Boolean -> DrawingReader.connect(connected) }
        Function("drawingReply") { id: String, json: String -> DrawingReader.receive(id, json) }
        AsyncFunction("takeScreenshot") { generation: String, promise: Promise ->
            val activity = appContext.currentActivity
            if (activity == null) promise.resolve(false)
            else ShakeReport.photograph(activity, generation) { promise.resolve(it) }
        }.runOnQueue(Queues.MAIN)
        Function("clientBlockId") { UUID.randomUUID().toString() }
        Function("clientRenderReply") { id: String, json: String -> renderer.reply(id, json) }
        Function("clientRendererSource") {
            runCatching {
                context.applicationContext.assets.open("nessie-chat/ClientsRenderer.generated.js")
                    .bufferedReader(Charsets.UTF_8).use { it.readText() }
            }.getOrNull()
        }
        AsyncFunction("transcribeTeamSegment") { key: String, pcm: String, promise: Promise ->
            dictation.transcribe(key, pcm, promise)
        }
        Function("dictationConnected") { connected: Boolean -> dictation.connect(connected) }
        Function("dictationReply") { id: String, json: String -> dictation.reply(id, json) }
        Function("dictationEvent") { json: String -> dictation.event(json) }
        Function("presentIncomingCall") { callId: String, channelId: String ->
            IncomingCalls.present(callId, channelId)
        }
        Function("keepReads") { origin: String, user: String, teams: List<Map<String, String>> ->
            ReadScopes.keep(context, origin, user, teams)
        }
        Function("admit") { data: Map<String, String>, origin: String -> admit(data, origin) }
        Function("assistant") { wire: String -> AssistantStore.receive(wire) }
        Function("accounts") { owner: String, wire: String ->
            synchronized(grants) {
                val current = routes.value[owner] ?: return@synchronized
                val accounts = runCatching { JSONArray(wire).rows() }.getOrDefault(emptyList())
                routes.value += owner to current.copy(accounts = accounts)
            }
        }
        Function("retire") { owner: String ->
            synchronized(grants) {
                if (owner.isEmpty()) grants.keys.toList().forEach(::retire) else retire(owner)
            }
            if (owner.isEmpty()) {
                FinanceAdmissionLease.clear()
                clearOutbox()
                PageReadCache.clear()
                NativeReadCache.shared.clear()
            }
        }
        // One person's session in one team is over. `AndroidPagesModule` drops what its screens had read.
        Function("retireScope") { generation: String ->
            synchronized(grants) {
                grants.filterValues { it.scope.first() == generation }.keys.forEach(::retire)
                clearOutbox()
            }
            FinanceAdmissionLease.clear()
            ShakeReport.forget(generation)
        }
        OnActivityEntersForeground {
            appContext.currentActivity?.let(SecretClipboard::returned)
            ShakeReport.listen(context) {
                val ready = appContext.currentActivity?.let(ShakeReport::ready) == true
                if (ready) sendEvent("onShake", emptyMap<String, Any>())
            }
        }
        OnActivityEntersBackground {
            FinanceAdmissionLease.clear()
            ShakeReport.stop()
            trimConnections()
        }
        OnDestroy {
            activitySockets.closeAll()
            removeConnectionTrimmer?.invoke()
            removeConnectionTrimmer = null
            FinanceAdmissionLease.clear()
            ShakeReport.stop()
            trimConnections()
            DrawingReader.connect(false)
            DrawingReader.send = null
            synchronized(grants) {
                grants.keys.toList().forEach(::retire); clearOutbox()
                PageReadCache.clear(); NativeReadCache.shared.clear()
            }
        }
    }

    private fun clearOutbox() { OutboxStore.clear(); OutboxOrder.clear(); OutboxEdits.clear() }

    private fun admit(data: Map<String, String>, origin: String) {
        val url = origin.toHttpUrl()
        require(url.encodedPath == "/" && url.query == null && url.fragment == null
            && url.username.isEmpty() && url.password.isEmpty()
            && (url.isHttps || url.host in setOf("localhost", "127.0.0.1", "::1")))
        val owner = data.getValue("owner")
        UUID.fromString(owner)
        // A session may follow its page to another query, and to nothing else.
        val scope = listOf("generation", "userId", "teamId", "organizationId").map { data.getValue(it) } +
            data.getValue("path").substringBefore('?')
        synchronized(grants) {
            val existing = grants[owner]
            val token = data.getValue("token")
            if (existing == null) grants[owner] = Grant(url, scope, token)
            else require(existing.scope == scope && existing.origin == url)
            val previous = routes.value[owner]
            val revision = (previous?.revision ?: 0) + if (existing?.token == token) 0 else 1
            if (existing != null && existing.token != token) FinanceAdmissionLease.clear()
            if (existing != null) existing.token = token
            val route = pageRoute(data, origin, revision, previous)
            OutboxEdits.enter(route)
            ChannelsLaunchCache.enter(context, route)
            ReadScopes.open(context)
            AndroidMemoryReclaimer.scheduleSettledTrim(route.generation)
            PersonStore.files(context).arrived(route.user)
            routes.value += owner to route
        }
    }

    internal fun retire(owner: String) {
        val grant = grants.remove(owner) ?: return
        renderer.retire(owner)
        dictation.retire(owner)
        PageConsent.retire(owner)
        routes.value -= owner
        grant.token = ""
        grant.renewing.clear()
        grant.calls.values.forEach(Call::cancel)
        grant.activity.forEach { it.cancel() }
        grant.files.forEach(File::delete)
    }

    internal suspend fun request(route: PageRoute, options: Map<String, String>, receive: ((PageEvent) -> Unit)?): String =
        if (options["kind"] == "render") renderer.render(route.owner, options) { route.owner in routes.value }
        else if (options["kind"] == "inboxActivity" || options["kind"] == "browserCanvas") {
            val canvas = options["kind"] == "browserCanvas"
            val path = if (canvas) requireNotNull(options["path"]) else "/api/v1/messaging/activity"
            require(!canvas || path.startsWith("/api/v1/executors/browser-sessions/") && path.endsWith("/canvas"))
            val (refused, request) = synchronized(grants) {
                val grant = grants[route.owner] ?: throw kotlinx.coroutines.CancellationException()
                grant.token to Request.Builder().url(requireNotNull(grant.origin.resolve(path)))
                    .header("Authorization", "Bearer ${grant.token}").build()
            }
            try {
                val register = { socket: okhttp3.WebSocket, open: Boolean ->
                    synchronized(grants) {
                        val grant = grants[route.owner]
                        if (!open) grant?.activity?.remove(socket)
                        else if (grant == null || routes.value[route.owner]?.revision != route.revision) socket.cancel()
                        else grant.activity.add(socket)
                    }
                    Unit
                }
                if (canvas) listenForBrowserCanvas(streaming, request, route, path, register, requireNotNull(receive))
                else listenForInboxActivity(streaming, request, inboxScopes(route, options["dashboard"]), route, register,
                    requireNotNull(receive))
            } catch (error: PageFailure) {
                val session = PageSessionSource.of(refused)
                if (error.code != "HTTP_401" || session == null) throw error
                // The screen opens an ended socket again, now with the newer bearer.
                if (!renew(session, refused)) throw PageFailure(error.code, error.detail, settled = true)
            }
            ""
        } else suspendCancellableCoroutine { continuation ->
            val id = "page-" + UUID.randomUUID()
            val preview = options["kind"] == "attachmentPreview"
            var pendingPreview: File? = null
            val valid = synchronized(grants) {
                val current = routes.value[route.owner]
                current != null && (!preview || current.revision == route.revision)
            }
            if (!valid) { continuation.cancel(); return@suspendCancellableCoroutine }
            perform(route.owner, id, options, { value ->
                if (preview) synchronized(grants) {
                    val file = pageCacheFile(value, context.cacheDir)
                    if (routes.value[route.owner]?.revision != route.revision) continuation.cancel()
                    if (continuation.isActive) pendingPreview = file else file.delete()
                }
                continuation.resume(value)
            }, { code, detail ->
                val settled = bearer(route.owner)?.let(PageSessionSource::of) != null
                continuation.resumeWithException(PageFailure(code, detail, settled))
            }, receive)
            continuation.invokeOnCancellation {
                synchronized(grants) {
                    cancel(route.owner, id)
                    pendingPreview?.delete()
                }
            }
        }

    private fun bearer(owner: String): String? = synchronized(grants) { grants[owner]?.token }

    private fun cancel(owner: String, id: String) {
        synchronized(grants) {
            grants[owner]?.renewing?.remove(id)
            grants[owner]?.calls?.get(id)?.cancel()
        }
    }

    /** Every page that holds the refused bearer takes the newer one. Its revision stays, so no read restarts. */
    private suspend fun renew(session: PageSessionAuthority, refused: String): Boolean {
        val newer = session.renew(refused) ?: return false
        FinanceAdmissionLease.clear()
        synchronized(grants) { grants.values.filter { it.token == refused }.forEach { it.token = newer } }
        return true
    }

    /** A bearer the app's own session issued is renewed here, and the refused request is sent once more. */
    private fun perform(owner: String, id: String, options: Map<String, String>, resolve: (String) -> Unit,
                        reject: (String, JSONObject?) -> Unit, receive: ((PageEvent) -> Unit)?) {
        val refused = bearer(owner)
        val route = routes.value[owner]
        send(owner, id, options, resolve, { code, detail ->
            val session = if (code == "HTTP_401") refused?.let(PageSessionSource::of) else null
            if (refused == null || session == null) return@send reject(code, detail)
            synchronized(grants) {
                grants[owner]?.takeIf { it.calls[id]?.isCanceled() != true }?.renewing?.add(id)
            }
            appContext.backgroundCoroutineScope.launch {
                try {
                    val renewed = renew(session, refused)
                    // A bearer is refused before the request is acted on, so a write is sent again too.
                    val wanted = synchronized(grants) { grants[owner]?.renewing?.remove(id) == true }
                    if (renewed && wanted) send(owner, id, options, resolve, { again, body ->
                        // The newer bearer is refused too: this session may read nothing any more.
                        if (again == "HTTP_401") ReadScopes.refuse(route)
                        reject(again, body)
                    }, receive)
                    else reject(code, detail)
                } catch (_: Exception) {
                    reject("ERR_CHAT_REQUEST", null)
                }
            }
        }, receive)
    }

    private fun send(owner: String, id: String, options: Map<String, String>, resolve: (String) -> Unit,
                     reject: (String, JSONObject?) -> Unit, receive: ((PageEvent) -> Unit)?) {
        val kind = options.getValue("kind")
        val path = options.getValue("path")
        val method = options.getValue("method")
        val (delta, early) = NativeDeltaHttp.prepare(routes.value[owner], kind, path, method, options)
        if (early == NativeDeltaHttp.CACHE_MISS_SENTINEL) { reject("CACHE_MISS", null); return }
        if (early != null) { resolve(early); return }
        val grant: Grant
        val call: Call
        synchronized(grants) {
            grant = requireNotNull(grants[owner])
            require(path.startsWith("/api/") && !path.contains('\\'))
            val target = requireNotNull(grant.origin.resolve(path))
            require(sameOrigin(target, grant.origin) && target.encodedPath.startsWith("/api/"))
            val builder = Request.Builder().url(target).header("Authorization", "Bearer ${grant.token}")
            NativeDeltaHttp.attachHeaders(builder, delta, options)
            builder.financeReadHeaders(method, target)
            builder.buildReadHeaders(method, target)
            if (method != "GET") builder.header("Origin", grant.origin.toString().removeSuffix("/"))
            if (kind == "stream") {
                builder.header("Accept", "text/event-stream")
                options["after"]?.takeIf { it.isNotEmpty() }?.let { builder.header("Last-Event-ID", it) }
            }
            val body = when {
                kind == "upload" -> uploadBody(options, context.contentResolver, uploadProgress(receive))
                method == "GET" -> null
                else -> pageJsonBody(method, target.encodedPath, options["body"].orEmpty())
            }
            val transport = when {
                kind == "stream" -> streaming
                body?.isOneShot() == true -> meetingClient
                else -> client
            }
            call = transport.newCall(builder.method(method, body).build())
            grant.calls[id] = call
        }
        call.enqueue(object : Callback {
            override fun onFailure(call: Call, e: IOException) {
                synchronized(grants) { grant.calls.remove(id) }
                reject("ERR_CHAT_NETWORK", null)
            }
            override fun onResponse(call: Call, response: Response) {
                var held = call
                try {
                    var next = response
                    var hops = 0
                    while (next.isRedirect) {
                        val redirected = next.use { previous ->
                            val url = previous.header("Location")?.let { previous.request.url.resolve(it) }
                            require(++hops <= 5 && method == "GET" && url != null
                                && url.username.isEmpty() && url.password.isEmpty())
                            val request = if (sameOrigin(url, previous.request.url)) previous.request.newBuilder().url(url)
                                else {
                                    require(mayLeaveOrigin(kind, path) && url.isHttps)
                                    Request.Builder().url(url)
                                }
                            client.newCall(request.build())
                        }
                        synchronized(grants) {
                            check(grants[owner] === grant && grant.calls[id]?.isCanceled() == false)
                            grant.calls[id] = redirected
                            held = redirected
                        }
                        next = redirected.execute()
                    }
                    next.use { result ->
                        val allowNotModified = NativeDeltaHttp.isConditionalNotModified(delta, options, result.code)
                        if (!result.isSuccessful && !allowNotModified) {
                            NativeDeltaHttp.noteFailure(delta, result.code)
                            val detail = runCatching {
                                JSONObject(result.peekBody(65536).string()).getJSONObject("error")
                            }.getOrNull()
                            reject("HTTP_${result.code}", detail)
                            return@use
                        }
                        val syncAtHeader = result.header("X-Nessie-Sync-At")
                        if (delta.scope.isNotEmpty() && !syncAtHeader.isNullOrEmpty()) {
                            NativeReadCache.shared.recordSyncAt(delta.scope, path, syncAtHeader)
                        }
                        NativeDeltaHttp.trackConditionalEtag(delta, options, path, result.header("ETag"))
                        val body = result.body
                        val value = when (kind) {
                            "stream" -> {
                                readEventStream(path, requireNotNull(body)) { name, cursor, data ->
                                    NativeDeltaHttp.noteLiveEvent(delta)
                                    receive?.invoke(pageEvent(path, name, cursor, data))
                                }
                                ""
                            }
                            "avatar" -> readAvatar(requireNotNull(body))
                            "download", "attachmentPreview" -> readDownload(
                                requireNotNull(body), options, context.cacheDir,
                            ) { file ->
                                synchronized(grants) { check(grants[owner] === grant); grant.files.add(file) }
                            }
                            else -> {
                                synchronized(grants) { check(grants[owner] === grant) }
                                if (result.code == 304 && !delta.allowsDelta) {
                                    NativeDeltaHttp.NOT_MODIFIED_SENTINEL
                                } else {
                                    NativeDeltaHttp.noteMutationOnComplete(delta)
                                    val resolved = NativeDeltaHttp.resolveJson(delta, result, syncAtHeader)
                                    if (resolved == null && !delta.isDeltaRetry) {
                                        perform(owner, id, options + ("deltaRetry" to "1"), resolve, reject, receive)
                                        return@use
                                    }
                                    resolved ?: throw IllegalStateException("Delta response could not be resolved")
                                }
                            }
                        }
                        synchronized(grants) { check(grants[owner] === grant) }
                        resolve(value)
                    }
                } catch (_: Exception) { reject("ERR_CHAT_NETWORK", null) }
                // A refused request may have been sent again under the same id by now.
                finally { synchronized(grants) { if (grant.calls[id] === held) grant.calls.remove(id) } }
            }
        })
    }

    private fun sameOrigin(a: HttpUrl, b: HttpUrl) = a.scheme == b.scheme && a.host == b.host && a.port == b.port
}
