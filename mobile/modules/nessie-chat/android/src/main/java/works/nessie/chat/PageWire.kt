package works.nessie.chat

import android.content.Context
import android.net.Uri
import okhttp3.Call
import okhttp3.HttpUrl
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.MultipartBody
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody
import okhttp3.Response
import okhttp3.ResponseBody
import okio.BufferedSink
import org.json.JSONObject
import java.io.File

/**
 * How a page's request reads its answer, whoever holds the credential: the work app's routes
 * (`NessieChatModule`) and the Nessie Family app (`FamilyTransport`) send and read the same way.
 */
internal object PageWire {
    fun sameOrigin(a: HttpUrl, b: HttpUrl) = a.scheme == b.scheme && a.host == b.host && a.port == b.port

    /** What a refused request says: `HTTP_<status>` and the server's own error, when it sent one. */
    fun failure(result: Response): PageFailure {
        val detail = runCatching { JSONObject(result.peekBody(65536).string()).getJSONObject("error") }.getOrNull()
        return PageFailure("HTTP_${result.code}", detail)
    }

    /**
     * Follows a GET's redirects by hand, so a credential never travels to another origin: only a
     * stored file or a picture may be fetched from elsewhere, over https and without the header.
     * `hop` is told each new call before it runs, so whoever asked can still cancel it.
     */
    fun followRedirects(
        client: OkHttpClient, first: Response, kind: String, path: String, method: String, hop: (Call) -> Unit,
    ): Response {
        var next = first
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
            hop(redirected)
            next = redirected.execute()
        }
        return next
    }

    /** Saves an answer into the app's cache, refusing more than `maxBytes`. The caller owns the file. */
    fun saveFile(cache: File, options: Map<String, String>, body: ResponseBody): File {
        val suffix = options["name"]?.substringAfterLast('.', "")?.takeIf { it.matches(Regex("[A-Za-z0-9]{1,12}")) }
        val file = File.createTempFile("chat-", suffix?.let { ".$it" } ?: ".bin", cache)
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
        } catch (error: Exception) {
            file.delete()
            throw error
        }
        return file
    }

    /** One file from the device, as the multipart form the upload routes read. */
    fun uploadBody(context: Context, options: Map<String, String>): RequestBody {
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
