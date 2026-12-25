package works.nessie.chat

import androidx.compose.runtime.Composable
import org.json.JSONObject
import works.nessie.ui.*

internal val adminComputerAgentLabels = mapOf("claude" to "Claude Code", "codex" to "Codex", "terminal" to "Terminal")

internal fun adminComputerAgentName(agent: String) = adminComputerAgentLabels[agent] ?: agent

/**
 * The readable terms of one reviewed revision, the same beside an approval as anywhere else. An agent's
 * grant is the `whole` suite, which never includes what only a person may do.
 */
@Composable
internal fun AdminComputerPermissionRows(session: AdminSession, revision: JSONObject, whole: Boolean) {
    val operationKeys = revision.strings("operationKeys")
    val keys = if (whole) operationKeys.filter { it != "workspace.promote" } else operationKeys
    NessieSection {
        keys.forEach { NessieListRow(session.adminText("executors.operations.${it}")) }
        val folders = revision.strings("workspaceFolders")
        AdminComputerTerm(
            session.adminText("computerPage.overview.folders"),
            folders.joinToString(", ").ifEmpty { session.adminText("computerPage.localApps.folder") },
        )
        if (folders.size > 1 && keys.any { it in setOf("command.run", "coding.launch", "coding.observe") }) {
            AdminComputerTerm(session.adminText("computerPage.localApps.choose"))
        }
        session.computerAppWords(revision, keys)?.let {
            AdminComputerTerm(session.adminText("computerPage.overview.apps"), it)
        }
        revision.optJSONObject("codingSessions")?.let { facts ->
            AdminComputerTerm(
                facts.strings("agents").joinToString(", ", transform = ::adminComputerAgentName),
                listOf(
                    facts.strings("rootNames").joinToString(", "),
                    facts.strings("environmentNames").joinToString(", "),
                    session.adminText("computerPage.localApps.user"),
                    facts.text("configDigest"),
                ).filter(String::isNotEmpty).joinToString("\n"),
            )
        }
        session.computerProgramWords(revision, keys)?.let {
            AdminComputerTerm(session.adminText("computerPage.overview.programs"), it)
        }
        if ("browser.open" in keys) AdminComputerTerm(session.adminText("computerPage.localApps.sites"))
        if ("coding.launch" in keys) AdminComputerTerm(session.adminText("computerPage.localApps.isolated"))
        if (whole && "workspace.promote" in operationKeys) {
            AdminComputerTerm(session.adminText("computerPage.localApps.approval"))
        }
    }
}

@Composable
private fun AdminComputerTerm(title: String, detail: String? = null) {
    NessieListRow(title, subtitle = detail, titleLines = 8, subtitleLines = 20)
}

private fun AdminSession.computerAppWords(revision: JSONObject, keys: List<String>): String? {
    val apps = "mcp.tools" in keys || "mcp.call" in keys
    if (!revision.has("mcpServers")) return if (apps) adminText("computerPage.overview.appsNone") else null
    val names = revision.strings("mcpServers").joinToString(", ")
    return if (apps) names else "$names · ${adminText("computerPage.localApps.toolsOff")}"
}

private fun AdminSession.computerProgramWords(revision: JSONObject, keys: List<String>): String? {
    val runs = "command.run" in keys
    if (!revision.has("commandAllowlist")) {
        return if (runs) adminText("computerPage.overview.programsNone") else null
    }
    val names = revision.strings("commandAllowlist").joinToString(", ")
    return if (runs) names else "$names · ${adminText("computerPage.localApps.runOff")}"
}
