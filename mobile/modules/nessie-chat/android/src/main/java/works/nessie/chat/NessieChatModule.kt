package works.nessie.chat

import android.net.Uri
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import okhttp3.Call
import okhttp3.Callback
import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.MultipartBody
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody
import okhttp3.Response
import okio.BufferedSink
import org.json.JSONObject
import org.json.JSONArray
import java.io.File
import java.io.IOException
import java.util.UUID
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException

/** Credentials and all network calls are owned by a single mounted route. */
class NessieChatModule : Module() {
    private class Grant(val origin: HttpUrl, val scope: List<String>, var token: String) {
        val calls = mutableMapOf<String, Call>()
        val activity = mutableSetOf<okhttp3.WebSocket>()
        val files = mutableListOf<File>()
    }
    private val grants = mutableMapOf<String, Grant>()
    // Only a route identity is observable. The credential never becomes Compose state.
    internal val routes = MutableStateFlow<Map<String, PageRoute>>(emptyMap())
    internal val dictation = PageDictation { id, command ->
        sendEvent("onDictation", mapOf("id" to id, "command" to command))
    }
    private val renderer = ClientRenderer { sendEvent("onClientRender", it) }
    private val client by lazy { OkHttpClient.Builder().followRedirects(false).followSslRedirects(false).build() }
    private val meetingClient by lazy { client.newBuilder().retryOnConnectionFailure(false).build() }
    private val streaming by lazy { client.newBuilder().dispatcher(okhttp3.Dispatcher()).readTimeout(0, TimeUnit.MILLISECONDS).build() }
    private val context get() = requireNotNull(appContext.reactContext)

    override fun definition() = ModuleDefinition {
        Name("NessieAndroidChat")
        Events("onChatStream", "onDictation", "onClientRender")
        Function("clientBlockId") { UUID.randomUUID().toString() }
        Function("clientRenderReply") { id: String, json: String -> renderer.reply(id, json) }
        Constant("dictationVersion") { 1 }
        Constant("financeSections") {
            listOf("menu", "receipts", "payroll", "issuer", "payrollSetup", "access", "businesses", "compliance", "settlements", "documents", "preparations", "drafts", "customers", "banks", "bank", "payables", "cashPlans", "bookReceipt", "reporting", "reports", "labels", "movement", "ledger", "monthEnd", "expenseReview", "ownPayslips", "ownDetails", "time", "home", "cash", "cashEdit", "cashLookup")
        }
        AsyncFunction("transcribeTeamSegment") { key: String, pcm: String, promise: Promise ->
            dictation.transcribe(key, pcm, promise)
        }
        Function("dictationConnected") { connected: Boolean -> dictation.connect(connected) }
        Function("dictationReply") { id: String, json: String -> dictation.reply(id, json) }
        Function("dictationEvent") { json: String -> dictation.event(json) }
        Function("admit") { data: Map<String, String>, origin: String ->
            admit(data, origin)
            if (data["path"] == "/channels") startup.remember(context, data, origin)
        }
        AsyncFunction("restoreLaunch") { origin: String, admin: String ->
            val result = runCatching { startup.restore(context, client, origin, admin) }
            synchronized(grants) {
                endLaunch()
                launchSession = result.getOrNull()
                mapOf("scope" to launchSession?.scope.orEmpty(),
                    "rejected" to (result.exceptionOrNull() is AndroidSessionStart.Rejected))
            }
        }
        AsyncFunction("renewLaunch") { owner: String, revision: String ->
            renewLaunch(owner, revision)
        }
        Function("openLaunch") { path: String, section: String ->
            synchronized(grants) {
                val session = launchSession ?: return@synchronized ""
                if (!session.permits(path, section)) return@synchronized ""
                val owner = UUID.randomUUID().toString()
                admit(session.grant + mapOf("owner" to owner, "path" to path), session.origin)
                val previous = session.owner
                val sheet = AndroidSessionStart.isSheet(path)
                val retain = sheet && previous != null &&
                    routes.value[previous]?.address?.let { !AndroidSessionStart.isSheet(it) } == true
                if (retain) session.parentOwner = previous else previous?.let(::retire)
                if (!sheet) {
                    session.parentOwner?.let(::retire)
                    session.parentOwner = null
                }
                session.owner = owner
                owner
            }
        }
        Function("dismissLaunchSheet") { child: String, parent: String ->
            synchronized(grants) {
                val session = launchSession ?: return@synchronized false
                if (session.owner != child || session.parentOwner != parent || parent !in grants) {
                    return@synchronized false
                }
                retire(child)
                session.owner = parent
                session.parentOwner = null
                true
            }
        }
        Function("endLaunch") { synchronized(grants) { endLaunch() } }
        Function("adminScreen") { owner: String, wire: String ->
            val snapshot = runCatching { JSONObject(wire) }.getOrNull() ?: return@Function
            synchronized(grants) {
                val current = routes.value[owner] ?: return@synchronized
                if (current.usesAdminScreen && snapshot.text("path") == current.address &&
                    snapshot.optInt("revision") > (current.adminScreen?.optInt("revision") ?: 0)) {
                    routes.value += owner to current.copy(adminScreen = snapshot)
                }
            }
        }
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
                OutboxOrder.clear()
                OutboxEdits.clear()
                PageReadCache.clear()
                (appContext.registry.getModule("NessieMailAttachment") as? NessieMailAttachmentModule)?.retireCache()
            }
        }
        Function("cancel") { owner: String, id: String -> synchronized(grants) { grants[owner]?.calls?.get(id)?.cancel() }; Unit }
        OnDestroy {
            synchronized(grants) { endLaunch(); grants.keys.toList().forEach(::retire); OutboxEdits.clear(); PageReadCache.clear() }
        }
        AsyncFunction("perform") { owner: String, id: String, options: Map<String, String>, promise: Promise ->
            try {
                perform(owner, id, options, { promise.resolve(it) }, { code, message, e, detail ->
                    // The JS transport unpacks this pair. Never forward the full error payload.
                    val apiCode = detail?.opt("code") as? String
                    val reason = if (options["errorDetail"] == "1" && !apiCode.isNullOrEmpty()) {
                        "nessie-http:" + JSONObject().put("code", apiCode).put("message", message.orEmpty())
                    } else message
                    promise.reject(code, reason, e)
                })
            }
            catch (error: Exception) { promise.reject("ERR_CHAT_REQUEST", error.message, error) }
        }
    }

    private val startup = AndroidSessionStart()
    private var launchSession: AndroidSessionStart.Session? = null

    internal fun listLaunchAccounts(owner: String) {
        val session = synchronized(grants) {
            launchSession?.takeIf { it.owner == owner && routes.value[owner]?.address == "/account-menu" }
        } ?: return
        val accounts = runCatching { startup.accounts(client, session) }.getOrNull() ?: return
        synchronized(grants) {
            if (launchSession !== session || session.owner != owner) return
            val current = routes.value[owner] ?: return
            routes.value += owner to current.copy(accounts = accounts)
        }
    }

    private fun renewLaunch(owner: String, revision: String): String {
        val previous = synchronized(grants) {
            val active = launchSession ?: return "stale"
            if (!active.owns(owner) || routes.value[owner]?.revision?.toString() != revision) return "stale"
            // A new credential immediately refused a second time needs account recovery.
            if (active.renewedAt?.let { android.os.SystemClock.elapsedRealtime() - it < 10_000 } == true) {
                return "unavailable"
            }
            active
        }
        // Keep network I/O outside the grant lock. A navigation can change which
        // owners need the new credential while the request is in flight.
        val fresh = try {
            startup.restore(context, client, previous.origin, previous.grant.getValue("adminOrigin"), previous)
        } catch (_: AndroidSessionStart.Rejected) {
            return "rejected"
        } catch (_: Exception) {
            null
        } ?: return "unavailable"
        synchronized(grants) {
            if (previous !== launchSession) return "stale"
            val owners = listOfNotNull(previous.parentOwner, previous.owner)
            val active = owners.map { routes.value[it] ?: return "unavailable" }
            if (active.any { !fresh.permits(it.address) }) {
                endLaunch()
                return "restricted"
            }
            fresh.owner = previous.owner
            fresh.parentOwner = previous.parentOwner
            fresh.renewedAt = android.os.SystemClock.elapsedRealtime()
            launchSession = fresh
            // The owner and generation stay stable. Only reads restart on a new revision.
            for (route in active) {
                admit(fresh.grant + mapOf("owner" to route.owner, "path" to route.address), fresh.origin, renewed = true)
            }
            return "renewed"
        }
    }

    private fun endLaunch() {
        val previous = launchSession ?: return
        launchSession = null
        previous.owner?.let(::retire)
        previous.parentOwner?.let(::retire)
        // A hosted session owns a different generation, even for the same team.
        AgentCalls.retire(previous.grant.getValue("generation"))
        PageReadCache.retire(previous.grant.getValue("generation"))
        OutboxEdits.clear()
    }

    private fun admit(data: Map<String, String>, origin: String, renewed: Boolean = false) {
        val url = origin.toHttpUrl()
        require(url.encodedPath == "/" && url.query == null && url.fragment == null
            && url.username.isEmpty() && url.password.isEmpty()
            && (url.isHttps || url.host in setOf("localhost", "127.0.0.1", "::1")))
        val owner = data.getValue("owner")
        UUID.fromString(owner)
        val scope = listOf("generation", "userId", "teamId", "organizationId", "path").map { data.getValue(it) }
        synchronized(grants) {
            val existing = grants[owner]
            val token = data.getValue("token")
            if (existing == null) grants[owner] = Grant(url, scope, token)
            else {
                require(existing.scope == scope && existing.origin == url)
            }
            val previous = routes.value[owner]
            val revision = (previous?.revision ?: 0) + if (!renewed && existing?.token == token) 0 else 1
            if (existing != null) existing.token = token
            val route = PageRoute(owner, data.getValue("path"), data.getValue("teamId"),
                data.getValue("userId"), data.getValue("organizationId"), revision, data.getValue("generation"),
                origin, data["messageLinkEntry"].orEmpty(),
                runCatching { JSONArray(data["teams"] ?: "[]").rows() }.getOrDefault(emptyList()),
                data["sections"]?.let { runCatching { JSONObject(it) }.getOrNull() }
                    ?.takeIf { it.id == data.getValue("path").substringBefore('?').substringBefore('#') }, previous?.accounts.orEmpty(),
                data["adminOrigin"] ?: origin, data["teamGoogleReviewURL"], data["highlightMessageId"].orEmpty(),
                data["nativeBrowserClientId"], previous?.adminScreen, data["adminPage"])
            OutboxEdits.enter(route)
            ChannelsLaunchCache.enter(context, route)
            routes.value += owner to route
        }
    }

    private fun retire(owner: String) {
        val grant = grants.remove(owner) ?: return
        renderer.retire(owner)
        dictation.retire(owner)
        PageConsent.retire(owner)
        routes.value -= owner
        grant.token = ""
        grant.calls.values.forEach(Call::cancel)
        grant.activity.forEach { it.cancel() }
        grant.files.forEach(File::delete)
    }

    internal suspend fun request(route: PageRoute, options: Map<String, String>, receive: ((PageEvent) -> Unit)?): String =
        if (options["kind"] == "render") renderer.render(route.owner, options) { route.owner in routes.value }
        else if (options["kind"] == "inboxActivity") {
            val request = synchronized(grants) {
                val grant = grants[route.owner] ?: throw kotlinx.coroutines.CancellationException()
                Request.Builder().url(requireNotNull(grant.origin.resolve("/api/v1/messaging/activity")))
                    .header("Authorization", "Bearer ${grant.token}").build()
            }
            listenForInboxActivity(streaming, request, route, register = { socket, open ->
                synchronized(grants) {
                    val grant = grants[route.owner]
                    if (!open) grant?.activity?.remove(socket)
                    else if (grant == null || routes.value[route.owner]?.revision != route.revision) socket.cancel()
                    else grant.activity.add(socket)
                }
            }, receive = requireNotNull(receive))
            ""
        } else suspendCancellableCoroutine { continuation ->
            val id = "page-" + UUID.randomUUID()
            val preview = options["kind"] == "attachmentPreview"
            var pendingPreview: File? = null
            synchronized(grants) {
                val current = routes.value[route.owner]
                if (current == null || preview && current.revision != route.revision) {
                    continuation.cancel()
                    return@suspendCancellableCoroutine
                }
                perform(route.owner, id, options, { value ->
                    if (preview) synchronized(grants) {
                        val file = pageCacheFile(value, context.cacheDir)
                        if (routes.value[route.owner]?.revision != route.revision) continuation.cancel()
                        if (continuation.isActive) pendingPreview = file else file.delete()
                    }
                    continuation.resume(value)
                }, { code, _, _, detail ->
                    continuation.resumeWithException(PageFailure(code, detail))
                }, receive)
            }
            continuation.invokeOnCancellation {
                synchronized(grants) {
                    grants[route.owner]?.calls?.get(id)?.cancel()
                    pendingPreview?.delete()
                }
            }
        }

    private fun perform(owner: String, id: String, options: Map<String, String>, resolve: (String) -> Unit,
                        reject: (String, String?, Throwable?, JSONObject?) -> Unit,
                        receive: ((PageEvent) -> Unit)? = null) {
        val kind = options.getValue("kind")
        val path = options.getValue("path")
        val method = options.getValue("method")
        val grant: Grant
        val call: Call
        synchronized(grants) {
            grant = requireNotNull(grants[owner])
            require(path.startsWith("/api/") && !path.contains('\\'))
            val target = requireNotNull(grant.origin.resolve(path))
            require(sameOrigin(target, grant.origin) && target.encodedPath.startsWith("/api/"))
            val builder = Request.Builder().url(target).header("Authorization", "Bearer ${grant.token}")
            if (method == "GET" && target.encodedPath in setOf("/api/v1/finance/me/receipts",
                    "/api/v1/finance/expense-review") && target.queryParameter("id") != null) {
                builder.header("x-nessie-employee-receipt-history", "1")
            }
            if (method == "GET" && target.encodedPath.startsWith("/api/v1/finance/payroll/periods/")) {
                builder.header("x-nessie-payroll-reporting-timezone", "1")
            }
            if (method == "GET" && target.encodedPath == "/api/v1/finance/access/payroll") {
                builder.header("x-nessie-payroll-self-assignment", "1")
            }
            if (method == "GET" && target.encodedPath.startsWith("/api/v1/finance/cash/receipts/") &&
                financeId(target.pathSegments.last())) {
                builder.header("x-nessie-finance-receipt-detail", "3")
            }
            if (method != "GET") builder.header("Origin", grant.origin.toString().removeSuffix("/"))
            if (kind == "stream") {
                builder.header("Accept", "text/event-stream")
                options["after"]?.takeIf { it.isNotEmpty() }?.let { builder.header("Last-Event-ID", it) }
            }
            val body = when {
                kind == "upload" -> uploadBody(options)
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
                reject("ERR_CHAT_NETWORK", e.message, e, null)
            }
            override fun onResponse(call: Call, response: Response) {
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
                                    val cleanPath = path.substringBefore('?')
                                    val allowCrossOrigin = ((kind == "download" || kind == "attachmentPreview") &&
                                        cleanPath.startsWith("/api/attachments/")) ||
                                        (kind == "avatar" && (cleanPath.startsWith("/api/attachments/") ||
                                            (cleanPath.startsWith("/api/v1/identity/users/") && cleanPath.endsWith("/avatar")) ||
                                            (cleanPath.startsWith("/api/v1/identity/team/members/") && cleanPath.endsWith("/avatar"))))
                                    require(allowCrossOrigin && url.isHttps)
                                    Request.Builder().url(url)
                                }
                            client.newCall(request.build())
                        }
                        synchronized(grants) {
                            check(grants[owner] === grant && grant.calls[id]?.isCanceled() == false)
                            grant.calls[id] = redirected
                        }
                        next = redirected.execute()
                    }
                    next.use { result ->
                        if (!result.isSuccessful) {
                            val detail = runCatching {
                                JSONObject(result.peekBody(65536).string()).getJSONObject("error")
                            }.getOrNull()
                            val message = detail?.opt("message") as? String
                            reject("HTTP_${result.code}", message ?: result.message, null, detail)
                            return@use
                        }
                        val body = requireNotNull(result.body)
                        val value = when (kind) {
                            "stream" -> {
                                fun publish(name: String, cursor: String, data: String) {
                                    if (receive != null) receive(PageEvent(name, cursor, data))
                                    else sendEvent("onChatStream", mapOf("owner" to owner, "id" to id,
                                        "event" to name, "cursor" to cursor, "data" to data))
                                }
                                if (path == "/api/v1/messaging/events/stream") {
                                    publish("connected", "", "{}")
                                }
                                var name = ""
                                var eventId = ""
                                val source = body.source()
                                while (!source.exhausted()) {
                                    val line = source.readUtf8Line() ?: break
                                    when (line.substringBefore(':')) {
                                        "event" -> name = line.substringAfter(':').trim()
                                        "id" -> eventId = line.substringAfter(':').trim()
                                        "data" -> {
                                            publish(name, eventId, line.substringAfter(':'))
                                            name = ""
                                            eventId = ""
                                        }
                                    }
                                }
                                ""
                            }
                            "avatar" -> {
                                val limit = 5 * 1024 * 1024
                                val stream = body.byteStream()
                                val buffer = ByteArray(16_384)
                                val output = java.io.ByteArrayOutputStream()
                                while (true) {
                                    val read = stream.read(buffer)
                                    if (read < 0) break
                                    check(output.size() + read <= limit) { "Avatar too large" }
                                    output.write(buffer, 0, read)
                                }
                                val bytes = output.toByteArray()
                                val contentType = body.contentType()?.let { "${it.type}/${it.subtype}" }?.lowercase() ?: ""
                                val prefix = bytes.take(2048).toByteArray().toString(Charsets.UTF_8).trimStart()
                                val sniffSvg = prefix.startsWith("<svg", ignoreCase = true) ||
                                    (prefix.startsWith("<?xml") && prefix.contains("<svg", ignoreCase = true))
                                val mime = when {
                                    contentType == "image/svg+xml" || sniffSvg -> "image/svg+xml"
                                    contentType in setOf("image/png", "image/jpeg", "image/jpg", "image/webp", "image/gif") ->
                                        if (contentType == "image/jpg") "image/jpeg" else contentType
                                    else -> "image/png"
                                }
                                avatarDataUrl(mime, bytes)
                            }
                            "download", "attachmentPreview" -> {
                                val suffix = options["name"]?.substringAfterLast('.', "")?.takeIf { it.matches(Regex("[A-Za-z0-9]{1,12}")) }
                                val file = File.createTempFile("chat-", suffix?.let { ".$it" } ?: ".bin", context.cacheDir)
                                try {
                                    val limit = options["maxBytes"]?.toLongOrNull() ?: Long.MAX_VALUE
                                    check(body.contentLength() <= limit)
                                    file.outputStream().use { output ->
                                        val input = body.byteStream()
                                        val buffer = ByteArray(16_384)
                                        var remaining = limit
                                        while (true) {
                                            val count = input.read(buffer)
                                            if (count == -1) break
                                            check(count <= remaining)
                                            remaining -= count
                                            output.write(buffer, 0, count)
                                        }
                                    }
                                    synchronized(grants) { check(grants[owner] === grant); grant.files.add(file) }
                                } catch (error: Exception) { file.delete(); throw error }
                                Uri.fromFile(file).toString()
                            }
                            else -> body.string()
                        }
                        synchronized(grants) { check(grants[owner] === grant) }
                        resolve(value)
                    }
                } catch (e: Exception) { reject("ERR_CHAT_NETWORK", e.message, e, null) }
                finally { synchronized(grants) { grant.calls.remove(id) } }
            }
        })
    }

    private fun sameOrigin(a: HttpUrl, b: HttpUrl) = a.scheme == b.scheme && a.host == b.host && a.port == b.port

    private fun uploadBody(options: Map<String, String>): RequestBody {
        val uri = Uri.parse(options.getValue("uri"))
        require(uri.scheme in setOf("content", "file"))
        val part = object : RequestBody() {
            override fun contentType() = options.getValue("mimeType").toMediaType()
            override fun writeTo(sink: BufferedSink) {
                val limit = options["maxBytes"]?.toLongOrNull() ?: Long.MAX_VALUE
                requireNotNull(context.contentResolver.openInputStream(uri)).use { input ->
                    val buffer = ByteArray(DEFAULT_BUFFER_SIZE)
                    var total = 0L
                    while (true) {
                        val count = input.read(buffer)
                        if (count < 0) break
                        total += count
                        check(total <= limit) { "Attachment too large" }
                        sink.write(buffer, 0, count)
                    }
                }
            }
        }
        val form = MultipartBody.Builder().setType(MultipartBody.FORM)
        options["fields"]?.let { data ->
            val fields = JSONObject(data)
            for (key in fields.keys()) form.addFormDataPart(key, fields.getString(key))
        }
        return form
            .addFormDataPart("file", options.getValue("name").replace(Regex("[\\r\\n\"\\\\]"), "_"), part).build()
    }
}
