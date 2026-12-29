package works.nessie.chat

import android.net.Uri
import androidx.compose.runtime.Composable
import androidx.compose.runtime.key
import org.json.JSONObject
import works.nessie.ui.*

/** Which agents may use one computer, as the accounts grants keep them. */
internal object AdminComputerGrants {
    fun path(computerId: String) = "/api/v1/identity/accounts/${Uri.encode("computer:$computerId")}/agents"

    suspend fun read(session: AdminSession, computerId: String): List<JSONObject> =
        session.get(path(computerId)).rows("agents")
}

/** The Agents tab. */
@Composable
internal fun AdminComputerAgents(session: AdminSession, data: AdminComputerData, actions: PageActions) {
    val name = "name" to data.name
    NessieSection {
        NessieListRow(
            session.adminText("computerPage.agents.title"),
            subtitle = if (data.canManage) session.adminText("computerPage.agents.description", name) + "\n" +
                session.adminText("computerPage.agents.pausesWorkHint", name)
            else session.adminText("computerPage.agents.adminsOnly", name),
            subtitleLines = 12,
        )
    }
    if (!data.canManage) return
    AdminComputerLoad(
        session, key = data.id to actions.version,
        failure = session.adminText("computerPage.agentsLoadFailed"), retainOnFailure = false,
        load = { AdminComputerGrants.read(session, data.id) },
    ) { agents -> AdminComputerAgentRows(session, data, actions, agents) }
}

@Composable
private fun AdminComputerAgentRows(
    session: AdminSession,
    data: AdminComputerData,
    actions: PageActions,
    agents: List<JSONObject>,
) {
    if (agents.isEmpty()) {
        NessieEmptyState(session.adminText("computerPage.agents.none"))
        return
    }
    val paused = data.access.rows("privateAssignments")
        .filter { it.text("principalKind") == "agent" && it.optBoolean("manageDevWork") }
        .map { it.text("agentId") }.toSet()
    val failure = session.adminText("computerPage.errors.agent")
    NessieSection {
        agents.forEach { agent ->
            val id = agent.text("agentId")
            key(id) {
                val words = arrayOf<Pair<String, Any?>>("agent" to agent.text("name"), "name" to data.name)
                NessieSwitchRow(
                    session.adminText("computerPage.agents.allow", *words),
                    agent.optBoolean("allowed"),
                    { allowed ->
                        actions.computerWrite(id, failure) {
                            session.put(
                                "${AdminComputerGrants.path(data.id)}/${segment(id)}",
                                JSONObject().put("allowed", allowed),
                            )
                        }
                    },
                    detail = agent.text("role").ifEmpty { null },
                    isBusy = actions.busy == id,
                )
                if (agent.optBoolean("allowed")) {
                    NessieSwitchRow(
                        session.adminText("computerPage.agents.allowPausesWork", *words),
                        id in paused,
                        { pausesWork ->
                            actions.computerWrite("pause:$id", failure) {
                                session.put(
                                    adminComputerPath(data.id, "/agents"),
                                    JSONObject().put("agentId", id).put("state", "allowed")
                                        .put("manageDevWork", pausesWork),
                                )
                            }
                        },
                        isBusy = actions.busy == "pause:$id",
                    )
                }
            }
        }
    }
}
