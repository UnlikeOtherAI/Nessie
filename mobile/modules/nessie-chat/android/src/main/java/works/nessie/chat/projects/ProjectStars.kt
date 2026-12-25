package works.nessie.chat

import org.json.JSONArray
import org.json.JSONObject

/**
 * A project's star, which lives in the person's preferences as on the web (`useStarredItems.ts`): the whole `starred`
 * list goes back with the project added at the end, or taken out. The favourites API has no project to offer, so a
 * star sent there is refused.
 */
internal object ProjectStars {
    /** Everything starred in a `me` record: channels, projects and people. */
    fun starred(me: JSONObject): List<JSONObject> = me.obj("user").obj("preferences").rows("starred")

    /** The projects a `me` record says are starred. */
    fun ids(me: JSONObject): Set<String> = starred(me).filter { it.text("type") == "project" }.map { it.id }.toSet()

    /** The list sent with a change: what is held, without the project, and with it last when it is starred. */
    fun list(starred: List<JSONObject>, project: String, on: Boolean): JSONArray {
        val kept = starred.filterNot { it.text("type") == "project" && it.id == project }
            .map { JSONObject().put("type", it.text("type")).put("id", it.id) }.toMutableList()
        if (on) kept += JSONObject().put("type", "project").put("id", project)
        return JSONArray(kept)
    }

    /** The same record with the project starred or not, as the menu shows it before the server answers. */
    fun withStar(me: JSONObject, project: String, on: Boolean): JSONObject {
        val shown = JSONObject(me.toString())
        val user = shown.optJSONObject("user") ?: JSONObject().also { shown.put("user", it) }
        val preferences = user.optJSONObject("preferences") ?: JSONObject().also { user.put("preferences", it) }
        preferences.put("starred", list(starred(me), project, on))
        return shown
    }

    /** `me` as the server saved it, which says what is starred now. */
    suspend fun set(session: PageSession, project: String, on: Boolean, me: JSONObject): JSONObject =
        session.exchange("/api/auth/me/preferences", "PATCH",
            JSONObject().put("starred", list(starred(me), project, on)))
}
