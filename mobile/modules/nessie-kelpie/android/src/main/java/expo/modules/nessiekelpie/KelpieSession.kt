package expo.modules.nessiekelpie

import com.kelpie.browser.account.KelpieUOAIdentity
import com.kelpie.browser.account.KelpieUOASession
import com.kelpie.browser.account.UOATransport
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeout
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.util.UUID
import java.util.concurrent.TimeUnit

/** One verified person; all authority stays in memory and retires with the host document. */
internal class KelpieSession private constructor(
    val subject: String,
    val localBinding: String?,
    initialGrant: KelpieGrant?,
    private val emit: (String, String, String) -> Unit,
) : KelpieUOASession {
    constructor(grant: KelpieGrant, emit: (String, String, String) -> Unit) : this(grant.subject, null, grant, emit)
    constructor(subject: String, binding: String, emit: (String, String, String) -> Unit) : this(subject, binding, null, emit)

    var grant: KelpieGrant? = initialGrant
        private set
    internal val sessionID get() = localBinding ?: grant?.session ?: ""
    override val identity = MutableStateFlow(KelpieUOAIdentity(initialGrant?.subject, initialGrant?.session))
    private val client = OkHttpClient.Builder().followRedirects(false).followSslRedirects(false)
        .callTimeout(20, TimeUnit.SECONDS).build()
    private var retired = false
    private var generation = 0
    private var pending: Pair<String, CompletableDeferred<KelpieGrant>>? = null

    suspend fun verifyOwner(candidate: KelpieGrant = grant ?: throw UOATransport.Failure(401)) {
        val attempt = generation
        val response = perform("/embedded/kelpie/me", "GET", null, null, candidate)
        checkCurrent(attempt)
        if (JSONObject(response.data.toString(Charsets.UTF_8)).getString("sub") != candidate.subject) fail(401)
    }

    suspend fun accept(candidate: KelpieGrant, requestId: String?) {
        if (retired || candidate.subject != subject || (requestId != null && pending?.first != requestId)) fail(401)
        val attempt = generation
        verifyOwner(candidate)
        checkCurrent(attempt)
        if (requestId != null && pending?.first != requestId) fail(401)
        if (candidate.session != grant?.session) generation += 1
        grant = candidate
        identity.value = KelpieUOAIdentity(candidate.subject, candidate.session)
        pending?.second?.complete(candidate)
        pending = null
    }

    fun reject(id: String, status: Int) {
        if (pending?.first != id) return
        pending?.second?.completeExceptionally(UOATransport.Failure(status))
        pending = null
        if (status == 401 || status == 403) deauthorize()
    }

    fun deauthorize() {
        if (retired) return
        grant = null
        generation += 1
        identity.value = KelpieUOAIdentity(null, null)
        pending?.second?.completeExceptionally(UOATransport.Failure(401))
        pending = null
        client.dispatcher.cancelAll()
    }

    fun retire() {
        if (retired) return
        deauthorize()
        retired = true
        client.connectionPool.evictAll()
    }

    private suspend fun current(force: Boolean = false): KelpieGrant {
        if (retired) fail(401)
        val available = grant ?: fail(503)
        if (!force && available.expiresAt > System.currentTimeMillis() + 15_000) return available
        pending?.let { return it.second.await() }
        val value = UUID.randomUUID().toString() to CompletableDeferred<KelpieGrant>()
        pending = value
        emit("session", value.first, sessionID)
        try { return withTimeout(15_000) { value.second.await() } }
        finally {
            if (!value.second.isCompleted) value.second.completeExceptionally(UOATransport.Failure(504))
            if (pending === value) pending = null
        }
    }

    override suspend fun request(path: String, method: String, body: String?, version: String?): UOATransport.Response =
        withContext(Dispatchers.Main.immediate) {
            val route = when (method to path) {
                "GET" to "/oauth/me" -> "/embedded/kelpie/me"
                "GET" to "/oauth/me/avatar" -> "/embedded/kelpie/me/avatar"
                "GET" to "/oauth/me/settings/browser/bookmarks", "PUT" to "/oauth/me/settings/browser/bookmarks" ->
                    "/embedded/kelpie/me/settings/browser/bookmarks"
                "POST" to "/oauth/kelpie/connect" -> {
                    val value = JSONObject(body ?: "{}")
                    if (value.keys().asSequence().toSet() != setOf("resource") || value.getString("resource") != KelpieGrant.RESOURCE) fail(400)
                    "/embedded/kelpie/connect"
                }
                else -> fail(403)
            }
            val initial = current()
            val attempt = generation
            try {
                val result = perform(route, method, body, version, initial)
                checkCurrent(attempt)
                result
            } catch (error: UOATransport.Failure) {
                checkCurrent(attempt)
                if (error.status != 401) throw error
                val renewed = current(true)
                val renewedAttempt = generation
                val result = perform(route, method, body, version, renewed)
                checkCurrent(renewedAttempt)
                result
            }
        }

    override suspend fun settingsRequest(): Request = withContext(Dispatchers.Main.immediate) {
        val value = current()
        Request.Builder().url("wss://authentication.unlikeotherai.com/embedded/kelpie/me/settings/browser/bookmarks/events")
            .header("Authorization", "Bearer "+value.token).build()
    }

    override fun signIn() { if (!retired) emit("signIn", UUID.randomUUID().toString(), sessionID) }
    override fun signOut() { if (!retired) emit("signOut", UUID.randomUUID().toString(), sessionID) }

    private fun checkCurrent(attempt: Int) { if (retired || generation != attempt) fail(401) }
    private fun fail(status: Int): Nothing = throw UOATransport.Failure(status)

    private suspend fun perform(route: String, method: String, body: String?, version: String?, candidate: KelpieGrant): UOATransport.Response =
        withContext(Dispatchers.IO) {
            if ((body?.toByteArray()?.size ?: 0) > 1_048_576) fail(400)
            val builder = Request.Builder().url(KelpieGrant.ISSUER + route)
                .header("Authorization", "Bearer "+candidate.token)
            version?.let { builder.header("If-Match", it) }
            builder.method(method, body?.toRequestBody("application/json".toMediaType()))
            client.newCall(builder.build()).execute().use { response ->
                if (!response.isSuccessful) fail(response.code)
                val output = ByteArrayOutputStream()
                response.body?.byteStream()?.use { input ->
                    val buffer = ByteArray(8192)
                    while (true) {
                        val size = input.read(buffer)
                        if (size < 0) break
                        if (output.size() + size > 1_048_576) fail(502)
                        output.write(buffer, 0, size)
                    }
                }
                UOATransport.Response(output.toByteArray(), response.header("ETag"))
            }
        }
}
