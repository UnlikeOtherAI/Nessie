package works.nessie.chat

import okhttp3.MediaType.Companion.toMediaType
import okhttp3.RequestBody
import okhttp3.RequestBody.Companion.toRequestBody
import okio.BufferedSink

/** Meeting creation has no server-side request ID. An interrupted response must
 * not let OkHttp replay an invitation, including as an HTTP follow-up. */
internal fun pageJsonBody(method: String, path: String, json: String): RequestBody {
    val delegate = json.toRequestBody("application/json".toMediaType())
    if (method != "POST" || path != "/api/v1/comms/calendar/meetings") return delegate
    return object : RequestBody() {
        override fun contentType() = delegate.contentType()
        override fun contentLength() = delegate.contentLength()
        override fun isOneShot() = true
        override fun writeTo(sink: BufferedSink) = delegate.writeTo(sink)
    }
}
