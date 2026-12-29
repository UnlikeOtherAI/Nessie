package works.nessie.chat

import android.content.ContentResolver
import android.net.Uri
import java.io.ByteArrayOutputStream
import java.io.File
import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.MultipartBody
import okhttp3.Request
import okhttp3.RequestBody
import okhttp3.ResponseBody
import okio.BufferedSink
import org.json.JSONObject

// What `NessieChatModule` sends and reads, apart from whose request it is.

private const val COPY_BUFFER = 16_384
private const val AVATAR_LIMIT = 5 * 1024 * 1024

internal fun pageOrigin(text: String): HttpUrl {
    val url = text.toHttpUrl()
    require(url.encodedPath == "/" && url.query == null && url.fragment == null
        && url.username.isEmpty() && url.password.isEmpty()
        && (url.isHttps || url.host in setOf("localhost", "127.0.0.1", "::1")))
    return url
}

/** The API receives the request. The app that opened the page is its origin, as at sign-in. */
internal fun PageRoute.pageRequest(target: HttpUrl, method: String): Request.Builder =
    Request.Builder().url(target).apply {
        if (method != "GET") header("Origin", pageOrigin(adminOrigin).toString().removeSuffix("/"))
    }

/** Finance answers in its newer shapes only to an app that says it can read them. */
internal fun Request.Builder.financeReadHeaders(method: String, target: HttpUrl) {
    if (method != "GET") return
    val path = target.encodedPath
    if (path in setOf("/api/v1/finance/me/receipts", "/api/v1/finance/expense-review") &&
        target.queryParameter("id") != null) header("x-nessie-employee-receipt-history", "1")
    if (path.startsWith("/api/v1/finance/payroll/periods/")) header("x-nessie-payroll-reporting-timezone", "1")
    if (path == "/api/v1/finance/access/payroll") header("x-nessie-payroll-self-assignment", "1")
    if (path.startsWith("/api/v1/finance/cash/receipts/") && financeId(target.pathSegments.last())) {
        header("x-nessie-finance-receipt-detail", "3")
    }
}

private val BUILD_EVIDENCE_PATH = Regex("/api/v1/executors/dev/(?:builds(?:/[^/]+)?|work/[^/]+)")
private val TICKET_WORK_DETAIL_PATH = Regex("/api/v1/executors/dev/work/[^/]+")

/**
 * A build's report carries its revision, coverage and set-up only for an app that says it can read them
 * (`BUILD_EVIDENCE_HEADER` in `packages/schemas/src/dev-builds.ts`). Ticket detail also opts into
 * provider and Nessie-agent token breakdowns (`TICKET_USAGE_DETAIL_HEADER`).
 */
internal fun Request.Builder.buildReadHeaders(method: String, target: HttpUrl) {
    if (method == "GET" && BUILD_EVIDENCE_PATH.matches(target.encodedPath)) header("x-nessie-build-evidence", "1")
    if (method == "GET" && TICKET_WORK_DETAIL_PATH.matches(target.encodedPath)) {
        header("x-nessie-ticket-usage-detail", "1")
    }
}

/** A file a parent opens from a child's chat (`api/src/routes/member-supervision.ts`). */
private val SUPERVISED_FILE =
    Regex("/api/v1/identity/people/[^/]+/supervision/conversations/[^/]+/attachments/[^/]+")

/** Stored files and faces may be handed over by a signed address on the file store; nothing else may leave. */
internal fun mayLeaveOrigin(kind: String, path: String): Boolean {
    val clean = path.substringBefore('?')
    if (clean.startsWith("/api/attachments/")) return kind in setOf("download", "attachmentPreview", "avatar")
    return when (kind) {
        "download", "attachmentPreview" -> SUPERVISED_FILE.matches(clean) || clean.endsWith("/download") &&
            (clean.startsWith("/api/v1/knowledge/pages/") || clean.startsWith("/api/v1/knowledge/attachments/"))
        "avatar" -> clean.endsWith("/avatar") &&
            (clean.startsWith("/api/v1/identity/users/") || clean.startsWith("/api/v1/identity/team/members/"))
        else -> false
    }
}

private const val PERSON_STREAM = "/api/v1/messaging/events/stream"

/** Under this a document's live lane says who else is in it and what changed. */
private const val DOCUMENT_LANES = "/api/v1/knowledge/pages/"

/** Told to the reader of a stream when it opens, before anything the server says on it. */
internal const val STREAM_CONNECTED = "connected"

/**
 * The person's stream sends whole messages (`{type, event, data, …}`); a thread's stream sends only the data.
 * Every screen reads the data, so the message is opened here, once.
 */
internal fun pageEvent(path: String, name: String, cursor: String, data: String): PageEvent {
    if (path != PERSON_STREAM) return PageEvent(name, cursor, data)
    val content = runCatching { JSONObject(data).optJSONObject("data") }.getOrNull()
    return PageEvent(name, cursor, content?.toString() ?: data)
}

/** Reads server-sent events until the server ends the stream. */
internal fun readEventStream(path: String, body: ResponseBody, publish: (String, String, String) -> Unit) {
    if (path == PERSON_STREAM || path.startsWith(DOCUMENT_LANES) && "/live?" in path) {
        publish(STREAM_CONNECTED, "", "{}")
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
}

internal fun readAvatar(body: ResponseBody): String {
    val stream = body.byteStream()
    val buffer = ByteArray(COPY_BUFFER)
    val output = ByteArrayOutputStream()
    while (true) {
        val read = stream.read(buffer)
        if (read < 0) break
        check(output.size() + read <= AVATAR_LIMIT) { "Avatar too large" }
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
    return avatarDataUrl(mime, bytes)
}

/** Writes the answer to a private file. [keep] takes it over, or refuses because its screen has closed. */
internal fun readDownload(
    body: ResponseBody, options: Map<String, String>, directory: File, keep: (File) -> Unit,
): String {
    val suffix = options["name"]?.substringAfterLast('.', "")?.takeIf { it.matches(Regex("[A-Za-z0-9]{1,12}")) }
    val file = File.createTempFile("chat-", suffix?.let { ".$it" } ?: ".bin", directory)
    try {
        val limit = options["maxBytes"]?.toLongOrNull() ?: Long.MAX_VALUE
        check(body.contentLength() <= limit)
        file.outputStream().use { output ->
            val input = body.byteStream()
            val buffer = ByteArray(COPY_BUFFER)
            var remaining = limit
            while (true) {
                val count = input.read(buffer)
                if (count == -1) break
                check(count <= remaining)
                remaining -= count
                output.write(buffer, 0, count)
            }
        }
        keep(file)
    } catch (error: Exception) {
        file.delete()
        throw error
    }
    return Uri.fromFile(file).toString()
}

/** An upload's progress, heard on the same channel as a stream's events. */
internal fun uploadProgress(receive: ((PageEvent) -> Unit)?): ((Float) -> Unit)? = receive?.let { heard ->
    { share -> heard(PageEvent(UPLOAD_PROGRESS, "", share.toString())) }
}

/** [sent] hears the share of the file written so far, for the composer's progress bar. */
internal fun uploadBody(
    options: Map<String, String>, files: ContentResolver, sent: ((Float) -> Unit)? = null,
): RequestBody {
    val uri = Uri.parse(options.getValue("uri"))
    require(uri.scheme in setOf("content", "file"))
    val part = object : RequestBody() {
        override fun contentType() = options.getValue("mimeType").toMediaType()
        override fun writeTo(sink: BufferedSink) {
            val limit = options["maxBytes"]?.toLongOrNull() ?: Long.MAX_VALUE
            requireNotNull(files.openInputStream(uri)).use { input ->
                val buffer = ByteArray(DEFAULT_BUFFER_SIZE)
                var total = 0L
                var shown = 0
                val size = options["size"]?.toLongOrNull() ?: -1L
                while (true) {
                    val count = input.read(buffer)
                    if (count < 0) break
                    total += count
                    check(total <= limit) { "Attachment too large" }
                    sink.write(buffer, 0, count)
                    val percent = if (size > 0) (total * 100 / size).toInt().coerceAtMost(100) else 0
                    if (percent > shown) {
                        shown = percent
                        sent?.invoke(percent / 100f)
                    }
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
