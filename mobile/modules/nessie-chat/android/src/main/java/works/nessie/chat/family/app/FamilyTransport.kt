package works.nessie.chat

import android.content.Context
import android.net.Uri
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.suspendCancellableCoroutine
import okhttp3.Call
import okhttp3.Callback
import okhttp3.HttpUrl
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import java.io.File
import java.io.IOException
import java.util.concurrent.TimeUnit
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException

/**
 * Every request a Nessie Family screen makes, sent by the app itself with the signed-in person's
 * access. It reads and writes the family's own API and nothing else: a path that is not `/api/…`
 * on the app's own server is refused before it is sent.
 */
internal class FamilyTransport(
    private val context: Context,
    private val endpoint: HttpUrl,
    /** The access in use now; empty when nobody is signed in. */
    private val token: () -> String,
) {
    private val client = OkHttpClient.Builder().followRedirects(false).followSslRedirects(false).build()
    private val streaming = client.newBuilder().readTimeout(0, TimeUnit.MILLISECONDS).build()
    private val files = mutableListOf<File>()

    /** Files a screen downloaded to show are the app's to clear when the person or family changes. */
    fun retire() {
        client.dispatcher.cancelAll()
        streaming.dispatcher.cancelAll()
        synchronized(files) {
            files.forEach(File::delete)
            files.clear()
        }
    }

    /**
     * `route` is the screen that asks. What it reads is kept on the device for its person and family,
     * so a screen opens with what it last showed and then asks only for what has changed.
     */
    suspend fun request(route: PageRoute, options: Map<String, String>, receive: ((PageEvent) -> Unit)?): String {
        val kind = options.getValue("kind")
        // The family app draws nothing through the work app's page renderer or its inbox socket.
        if (kind == "render" || kind == "inboxActivity") throw PageFailure("UNSUPPORTED")
        val access = token()
        if (access.isEmpty()) throw CancellationException()
        val path = options.getValue("path")
        val method = options.getValue("method")
        require(path.startsWith("/api/") && !path.contains('\\'))
        val (delta, kept) = NativeDeltaHttp.prepare(route, kind, path, method, options)
        if (kept == NativeDeltaHttp.CACHE_MISS_SENTINEL) throw PageFailure("CACHE_MISS")
        if (kept != null) return kept
        val target = requireNotNull(endpoint.resolve(path))
        require(PageWire.sameOrigin(target, endpoint) && target.encodedPath.startsWith("/api/"))
        val builder = Request.Builder().url(target).header("Authorization", "Bearer $access")
        if (method != "GET") builder.header("Origin", endpoint.toString().removeSuffix("/"))
        NativeDeltaHttp.attachHeaders(builder, delta, options)
        if (kind == "stream") {
            builder.header("Accept", "text/event-stream")
            options["after"]?.takeIf { it.isNotEmpty() }?.let { builder.header("Last-Event-ID", it) }
        }
        val body = when {
            kind == "upload" -> PageWire.uploadBody(context, options)
            method == "GET" -> null
            else -> pageJsonBody(method, target.encodedPath, options["body"].orEmpty())
        }
        val call = (if (kind == "stream") streaming else client).newCall(builder.method(method, body).build())
        val answer = suspendCancellableCoroutine<String?> { continuation ->
            var running: Call = call
            continuation.invokeOnCancellation { synchronized(this) { running }.cancel() }
            call.enqueue(object : Callback {
                override fun onFailure(call: Call, e: IOException) {
                    if (continuation.isActive) continuation.resumeWithException(PageFailure("ERR_CHAT_NETWORK"))
                }

                override fun onResponse(call: Call, response: Response) {
                    try {
                        val next = PageWire.followRedirects(client, response, kind, path, method) { redirected ->
                            synchronized(this@FamilyTransport) { running = redirected }
                            if (!continuation.isActive) redirected.cancel()
                        }
                        val value = next.use { result -> read(result, delta, options, receive) }
                        if (continuation.isActive) continuation.resume(value)
                    } catch (failure: PageFailure) {
                        if (continuation.isActive) continuation.resumeWithException(failure)
                    } catch (_: Exception) {
                        if (continuation.isActive) continuation.resumeWithException(PageFailure("ERR_CHAT_NETWORK"))
                    }
                }
            })
        }
        // A change that does not fit what is kept is read again, whole.
        return answer ?: request(route, options + ("deltaRetry" to "1"), receive)
    }

    private fun read(
        result: Response, delta: DeltaRequestContext, options: Map<String, String>, receive: ((PageEvent) -> Unit)?,
    ): String? {
        val unchanged = result.code == 304 && delta.allowsDelta && !delta.isDeltaRetry && delta.cachedRecord != null
        if (!result.isSuccessful && !unchanged) {
            NativeDeltaHttp.noteFailure(delta, result.code)
            throw PageWire.failure(result)
        }
        val body = requireNotNull(result.body)
        return when (options.getValue("kind")) {
            "stream" -> NativeDeltaHttp.readSse(delta.path, body) { name, cursor, data ->
                receive?.invoke(PageEvent(name, cursor, data))
            }
            "avatar" -> NativeDeltaHttp.readAvatar(body)
            "download", "attachmentPreview" -> {
                val file = PageWire.saveFile(context.cacheDir, options, body)
                synchronized(files) { files.add(file) }
                Uri.fromFile(file).toString()
            }
            else -> {
                NativeDeltaHttp.noteMutationOnComplete(delta)
                val syncAt = result.header("X-Nessie-Sync-At")
                if (!syncAt.isNullOrEmpty()) NativeReadCache.shared.recordSyncAt(delta.scope, delta.path, syncAt)
                val value = NativeDeltaHttp.resolveJson(delta, result, syncAt)
                check(value != null || !delta.isDeltaRetry) { "The answer could not be read" }
                value
            }
        }
    }
}
