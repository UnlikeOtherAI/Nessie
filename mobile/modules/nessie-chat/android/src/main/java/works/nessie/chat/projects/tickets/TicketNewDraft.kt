package works.nessie.chat

import android.util.Log
import org.json.JSONException
import org.json.JSONObject

/*
 * A new ticket's words and choices, kept on this device until it is made. The web keeps its draft, so
 * closing or swiping the sheet away loses nothing. The store is the person's own, under their server,
 * organisation and team; `destination` in its name is the board or epic, or New ticket itself.
 */

/** The draft as it was left; empty when there is none or it cannot be read. */
internal suspend fun ClientDraftStore.readTicket(): JSONObject = try {
    read()
} catch (error: java.io.IOException) {
    Log.i("NessieProjects", "A ticket draft was not read", error)
    JSONObject()
} catch (error: JSONException) {
    Log.i("NessieProjects", "A ticket draft was not read", error)
    JSONObject()
}

/** Keeps the draft as it stands. An empty one, or one holding a credential, keeps nothing. */
internal fun ClientDraftStore.keepTicket(
    title: String, detail: String, choices: JSONObject, points: String = "", purpose: String = "",
) {
    val words = listOf(title, purpose, detail, points)
    if (words.all { it.isBlank() } || ChatSecretScan.capture(words.joinToString("\n")) != null) {
        enqueueEdit(JSONObject())
        return
    }
    enqueueEdit(
        JSONObject().put("title", title).put("purpose", purpose).put("detail", detail).put("points", points)
            .put("choices", JSONObject(choices.toString())),
    )
}
