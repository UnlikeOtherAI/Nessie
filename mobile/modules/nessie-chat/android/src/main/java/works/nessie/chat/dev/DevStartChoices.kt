package works.nessie.chat

import org.json.JSONObject

/** What the New session form may offer and whether the choice stands, as `NewSessionDialog` decides it. */
internal class DevStartChoices(catalog: JSONObject?, agent: String, model: String, effort: String) {
    val hasCatalog = catalog != null
    val providers = offered(catalog)
    val provider = agent
    val providerMissing = providers.isNotEmpty() && provider !in providers
    private val entry = catalog?.obj("providers")?.obj(provider) ?: JSONObject()
    val listed = entry.text("status")
    val models = if (listed == "listed") entry.rows("models") else emptyList()
    val selected = models.firstOrNull {
        if (model.isEmpty()) it.optBoolean("isDefault") else it.optBoolean("selectable") && it.id == model
    }
    val efforts = selected?.rows("efforts").orEmpty()
        .filter { !it.has("selectable") || it.optBoolean("selectable") }.map { it.text("level") }

    /** A model or effort the computer does not offer: Start waits for another. */
    val showChoices = hasCatalog || model.isNotEmpty() || effort.isNotEmpty() || agent != "codex"
    val invalid = showChoices && (selected == null || (effort.isNotEmpty() && effort !in efforts))

    val invalidKey get() = when (listed) {
        "unavailable" -> "newSession.unavailable.model_unavailable"
        "listed" -> "newSession.chooseModel"
        else -> "newSession.modelsUnknown"
    }

    companion object {
        fun offered(catalog: JSONObject?) = listOf("codex", "claude").filter {
            catalog?.obj("providers")?.has(it) == true
        }
        fun name(provider: String) = if (provider == "claude") "Claude Code" else "Codex"
    }
}

private val knownStartRefusals = setOf(
    "coding_session_folder_unreachable", "coding_session_path_invalid", "coding_session_quota_exceeded",
    "coding_session_root_unavailable", "coding_session_root_unknown", "not_started", "outcome_unknown",
    "coding_session_model_unavailable",
)

/** Why a start did not go through, in the web's words for each code. */
internal fun devStartRefusal(
    session: PageSession, status: JSONObject, attempt: JSONObject?, root: String,
): String? = when (status.text("state")) {
    "unavailable" -> session.devWord("newSession.unavailable", status.text("reason"))
    "refused" -> {
        val code = status.text("code")
        var folder = attempt?.text("root") ?: root
        if (code == "coding_session_folder_unreachable" && attempt != null) {
            val path = attempt.text("path")
            folder = attempt.text("root") + if (path.isEmpty()) "" else "/$path"
        }
        if (code in knownStartRefusals) session.dev("newSession.refused.$code", "folder" to folder)
        else session.dev("newSession.refused.other")
    }
    else -> null
}

internal fun devStartModelRefused(status: JSONObject): Boolean =
    status.text("state") == "unavailable" && status.text("reason") == "model_unavailable" ||
        status.text("state") == "refused" && status.text("code") == "coding_session_model_unavailable"
