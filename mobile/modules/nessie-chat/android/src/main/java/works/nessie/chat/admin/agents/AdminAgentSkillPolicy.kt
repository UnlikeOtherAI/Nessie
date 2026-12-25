package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch
import org.json.JSONObject

/** Whether an agent may use a skill, and whether it reads it before every task. */
internal data class AdminAgentSkillChoice(val use: Boolean, val always: Boolean)

/**
 * An agent's choices of skills, saved as each switch is pressed.
 * Presses are saved one after another, each built on the policy the last save returned.
 */
internal class AdminAgentSkillPolicy(
    private val session: AdminSession, agentId: String, private val scope: CoroutineScope,
) {
    enum class Failure { Conflict, Failed }

    private val path = AdminAgentPath.agent(agentId, "/skills")
    var saved by mutableStateOf<JSONObject?>(null)
        private set
    var problem by mutableStateOf<String?>(null)
        private set
    var failure by mutableStateOf<Failure?>(null)
        private set

    /** A choice of the agent's own per skill. An empty one puts the skill back to what it inherits. */
    private var pending by mutableStateOf<Map<String, String>>(emptyMap())
    private var waiting: Map<String, String> = emptyMap()
    private var saving = false

    val editable: Boolean get() = saved?.optBoolean("canEdit") == true
    private val opened: Boolean get() = saved?.text("mode") == "all_published"

    /** Saved choices for skills that no longer exist. */
    val missing: List<String>
        get() = saved?.rows("unavailableSelections").orEmpty().map { it.text("slug") }
            .filter { SLUG + it !in pending }

    suspend fun load() {
        problem = null
        try {
            saved = session.get(path)
        } catch (gone: CancellationException) {
            throw gone
        } catch (error: Exception) {
            problem = session.errorMessage(error, session.adminText("platformSkills.loadError"))
        }
    }

    fun choice(skill: String, shipped: String): AdminAgentSkillChoice {
        val own = pending[skill]
            ?: saved?.rows("selections")?.firstOrNull { it.text("skillId") == skill }?.text("loadMode").orEmpty()
        return if (own.isEmpty()) inherited(shipped) else AdminAgentSkillChoice(own != "excluded", own == "always")
    }

    /** A choice that says what the skill inherits anyway is dropped, so a Nessie default stays a default. */
    fun choose(skill: String, shipped: String, choice: AdminAgentSkillChoice) {
        val usual = inherited(shipped)
        val same = choice.use == usual.use && (!choice.use || choice.always == usual.always)
        save(skill, if (same) "" else if (!choice.use) "excluded" else if (choice.always) "always" else "available")
    }

    fun remove(slug: String) = save(SLUG + slug, "")

    private fun inherited(shipped: String): AdminAgentSkillChoice =
        if (shipped.isEmpty()) AdminAgentSkillChoice(use = opened, always = false)
        else AdminAgentSkillChoice(use = true, always = shipped == "always")

    private fun save(key: String, value: String) {
        if (!editable) return
        failure = null
        pending = pending + (key to value)
        waiting = waiting + (key to value)
        if (saving) return
        saving = true
        scope.launch {
            try {
                drain()
            } finally {
                saving = false
            }
        }
    }

    private suspend fun drain() {
        while (waiting.isNotEmpty()) {
            val policy = saved ?: return
            val patch = waiting
            waiting = emptyMap()
            try {
                saved = session.put(path, body(policy, patch))
                // A later press of the same switch stays drawn until its own save lands.
                pending = pending.filter { patch[it.key] != it.value }
            } catch (gone: CancellationException) {
                throw gone
            } catch (error: Exception) {
                // A refused save draws every switch back to what the server holds now.
                waiting = emptyMap()
                pending = emptyMap()
                failure = if (error.agentStatus == 409) Failure.Conflict else Failure.Failed
                load()
            }
        }
    }

    private fun body(policy: JSONObject, patch: Map<String, String>): JSONObject {
        val kept = policy.rows("selections").filter { it.text("skillId") !in patch }
            .map { mapOf("skillId" to it.text("skillId"), "loadMode" to it.text("loadMode")) }
        val chosen = patch.filter { !it.key.startsWith(SLUG) && it.value.isNotEmpty() }
            .map { mapOf("skillId" to it.key, "loadMode" to it.value) }
        val unavailable = policy.rows("unavailableSelections").filter { SLUG + it.text("slug") !in patch }
            .map { mapOf("slug" to it.text("slug"), "loadMode" to it.text("loadMode")) }
        return agentBody(
            "mode" to policy.text("mode"), "revision" to policy.agentWhole("revision"),
            "selections" to kept + chosen, "unavailableSelections" to unavailable,
        )
    }

    private companion object {
        const val SLUG = "slug:"
    }
}
