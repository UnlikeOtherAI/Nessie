package works.nessie.chat

import android.util.Log
import org.json.JSONObject
import works.nessie.ui.*

internal const val DEEP_TEST = "/api/v1/integrations/deeptest"

/** The web's `deepTest` words, held in the Projects catalogue. */
internal fun PageSession.deep(key: String, vararg args: Pair<String, Any?>): String = proj("deepTest.$key", *args)

internal val PageSession.reviewWords: ReviewWords
    get() = { key, values -> deep(key, *values) }

/** The server words why it refused; anything else is said in the web's words. */
internal fun PageSession.deepFailure(fallback: String): (Exception) -> String = { error ->
    Log.i("NessieProjects", "A code review request failed", error)
    (error as? PageFailure)?.detail?.text("message")?.ifEmpty { null } ?: fallback
}

internal fun deepSeverityTone(severity: String): NessieTone = when (severity) {
    "critical" -> NessieTone.Danger
    "high" -> NessieTone.Warning
    "medium" -> NessieTone.Info
    else -> NessieTone.Neutral
}

internal fun deepTicketTone(progress: String): NessieTone = when (progress) {
    "doing" -> NessieTone.Info
    "fixed" -> NessieTone.Accent
    "verified" -> NessieTone.Success
    else -> NessieTone.Neutral
}

internal fun deepReviewTone(state: String): NessieTone = when (state) {
    "finished" -> NessieTone.Success
    "preparing", "running" -> NessieTone.Info
    "stuck" -> NessieTone.Warning
    "failed" -> NessieTone.Danger
    else -> NessieTone.Neutral
}

internal fun deepPersonTone(state: String): NessieTone = when (state) {
    "verified" -> NessieTone.Success
    "checking" -> NessieTone.Info
    "refused" -> NessieTone.Danger
    else -> NessieTone.Warning
}

/** May this person open security projects and start one? */
internal fun deepGranted(access: JSONObject): Boolean =
    access.obj("identity").text("state") == "verified" && access.obj("agreement").text("state") == "signed"

/** The people of this team somebody can be chosen from: everybody but the reader. */
internal suspend fun PageSession.deepColleagues(): List<JSONObject> =
    projRows("/api/v1/identity/users").filter { it.id != route.user }

/** The strings of a JSON array of words. */
internal fun JSONObject.words(name: String): List<String> {
    val list = optJSONArray(name) ?: return emptyList()
    return (0 until list.length()).map { list.optString(it) }
}
