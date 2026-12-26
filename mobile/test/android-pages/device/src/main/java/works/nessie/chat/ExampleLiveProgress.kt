package works.nessie.chat

import org.json.JSONArray
import org.json.JSONObject

private const val LIVE_PROGRESS_API = "/api/v1/messaging/live-progress"

/** Three pieces of work on a person's phone; Stop takes one off, as the server does. */
internal class ExampleLiveProgress {
    private val records = mutableListOf(
        record("5d0c7f1e-2f55-4a39-9f0e-6a1c2f3d4b01", "Tabitha", "steps", "Release 2.4", "Sign the installer", 3, 8),
        record("5d0c7f1e-2f55-4a39-9f0e-6a1c2f3d4b02", "Morgan", "tickets", null, "Print the spring catalogue", 2, 5),
        record("5d0c7f1e-2f55-4a39-9f0e-6a1c2f3d4b03", "Studio agent", null, null, null, 0, 0),
    )

    fun response(path: String, method: String?): String? {
        val route = path.substringBefore('?')
        if (route == LIVE_PROGRESS_API) return JSONArray(records).toString()
        if (!route.startsWith("$LIVE_PROGRESS_API/") || !route.endsWith("/stop")) return null
        check(method == "POST")
        val id = route.removePrefix("$LIVE_PROGRESS_API/").removeSuffix("/stop")
        if (!records.removeAll { it.getString("id") == id }) throw PageFailure("HTTP_404")
        return "{}"
    }

    /** `parts` is null while the work has not been read yet, a few seconds after the start. */
    private fun record(
        id: String, agent: String, parts: String?, title: String?, detail: String?, done: Int, total: Int,
    ): JSONObject {
        val content = if (parts == null) JSONObject.NULL else JSONObject().put("state", "working").put("parts", parts)
            .put("title", title ?: JSONObject.NULL).put("detail", detail).put("detailKey", JSONObject.NULL)
            .put("done", done).put("total", total).put("fraction", done.toDouble() / total)
            .put("stepDone", JSONObject.NULL).put("stepTotal", JSONObject.NULL).put("stepUnit", JSONObject.NULL)
        return JSONObject().put("id", id).put("agentName", agent).put("content", content)
            .put("ticketCount", if (parts == "tickets") total else 0).put("path", "/channels/room")
            .put("startedAt", "2026-12-26T09:00:00Z").put("changedAt", "2026-12-26T09:30:00Z")
    }
}
