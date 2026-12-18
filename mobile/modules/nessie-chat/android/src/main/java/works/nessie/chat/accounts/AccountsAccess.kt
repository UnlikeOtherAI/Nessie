package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

@Composable
internal fun ClientsAccountAccess(session: PageSession, endpoint: JSONObject, actions: PageActions) {
    fun label(key: String) = clientsAccountsCopy(session, key)
    val path = "$clientsAccountsApi/${segment(endpoint.id)}"
    val read = readPage("$path/grants", actions.version) { session.get("$path/grants") }
    val grants = read.value ?: run {
        if (read.failed) NessieErrorState(label("accounts.error"), onRetry = actions::refresh)
        return
    }
    fun update(suffix: String, method: String, body: JSONObject? = null) {
        actions.submit(suffix, label("accounts.error")) {
            session.exchange("$path/$suffix", method, body)
            actions.refresh()
        }
    }
    val existing = grants.rows("grants")
    val roles = listOf("responder", "manager").map { it to label("accounts.roles.$it") }
    val manage = grants.optBoolean("canManage")
    NessieSection(title = label("accounts.access")) {
        for (grant in existing) {
            val user = segment(grant.text("userId"))
            if (user.isEmpty()) continue
            val role = grant.text("role")
            if (manage) {
                ClientMarketingChoice(grant.clientMarketingLabel(), role, roles) {
                    update("grants/$user", "PUT", clientMarketingBody("role" to it))
                }
                PageButton(label("accounts.remove") + " · " + grant.clientMarketingLabel(), actions.busy == null) {
                    update("grants/$user", "DELETE", clientMarketingBody("remove" to true))
                }
            } else NessieValueRow(grant.clientMarketingLabel(), label("accounts.roles.$role"))
        }
        if (manage) {
            val candidates = readPage("$path/grant-candidates", actions.version) {
                session.get("$path/grant-candidates").rows("users")
            }
            if (candidates.failed) NessieErrorState(label("accounts.error"), onRetry = actions::refresh)
            var person by remember(path) { mutableStateOf("") }
            var role by remember(path) { mutableStateOf("responder") }
            val unused = candidates.value.orEmpty().filter { candidate -> existing.none { it.text("userId") == candidate.id } }
            ClientMarketingChoice(label("accounts.addPerson"), person, unused.clientMarketingOptions()) { person = it }
            ClientMarketingChoice(label("accounts.grantRole"), role, roles) { role = it }
            PageButton(label("accounts.addAccess"), segment(person).isNotEmpty() &&
                unused.any { it.id == person } && actions.busy == null) {
                update("grants/${segment(person)}", "PUT", clientMarketingBody("role" to role))
                person = ""
            }
            if (endpoint.text("provider") == "email") {
                ClientMarketingChoice(label("accounts.monitor"), grants.text("monitorUserId"),
                    existing.map { it.text("userId") to it.clientMarketingLabel() }) {
                    update("monitor", "PATCH", clientMarketingBody("monitorUserId" to it))
                }
            }
        }
    }
}

@Composable
internal fun ClientsAccountAgents(session: PageSession, endpoint: JSONObject, actions: PageActions) {
    fun label(key: String) = clientsAccountsCopy(session, key)
    val path = "$clientsAccountsApi/${segment(endpoint.id)}"
    val email = endpoint.text("provider") == "email"
    val modePrefix = if (email) "agents.emailModes." else "agents.modes."
    val modes = (listOf("read", "on_request", "draft") + if (email) emptyList() else listOf("auto"))
        .map { it to label(modePrefix + it) }
    val read = readPage("$path/agents", actions.version) {
        session.get("$path/agents").rows("agents") to session.get("$path/agent-candidates").rows("agents")
    }
    if (read.failed) NessieErrorState(label("accounts.error"), onRetry = actions::refresh)
    val (agents, candidates) = read.value ?: return
    fun save(id: String, method: String, body: JSONObject? = null) {
        val suffix = segment(id)
        if (suffix.isEmpty()) return
        actions.submit("agent", label("accounts.error")) {
            session.exchange("$path/agents/$suffix", method, body)
            actions.refresh()
        }
    }
    NessieSection(title = label("agents.title")) {
        if (agents.isEmpty()) PageNote(label("agents.empty"))
        for (agent in agents) key(agent.text("agentId")) {
            val id = agent.text("agentId")
            val mode = agent.text("mode").let { if (email && it == "auto") "draft" else it }
            ClientMarketingLink(agent.clientMarketingLabel()) { session.open("/admin/agents/${segment(id)}") }
            ClientMarketingChoice(clientsAccountsCopy(session, "agents.roleFor", "agent" to agent.clientMarketingLabel()),
                mode, modes) { save(id, "PUT", clientMarketingBody("mode" to it)) }
            if (mode in listOf("auto", "draft")) {
                ClientsAccountSavedField(session, "agents.instructions.label", agent.text("instructions"), actions,
                    multiline = true) {
                    if (it.length <= 4000) save(id, "PUT", clientMarketingBody("mode" to mode, "instructions" to it))
                }
                if (email) ClientMarketingChoice(
                    clientsAccountsCopy(session, "agents.questionChannelFor", "agent" to agent.clientMarketingLabel()),
                    agent.text("questionChannelId"), listOf("" to label("agents.questionOff")) +
                        agent.rows("questionChannels").clientMarketingOptions(),
                ) { save(id, "PUT", clientMarketingBody("mode" to mode, "questionChannelId" to it.ifEmpty { null })) }
            }
            if (!agent.optBoolean("authorized")) {
                PageNote(label("agents.unauthorized"))
                PageButton(label("agents.reauthorize"), actions.busy == null) {
                    save(id, "PUT", clientMarketingBody("mode" to mode))
                }
            }
            PageButton(label("accounts.remove") + " · " + agent.clientMarketingLabel(), actions.busy == null) {
                save(id, "DELETE", clientMarketingBody("remove" to true))
            }
        }
        if (candidates.isEmpty()) {
            PageNote(label("agents.noCandidates"))
            PageButton(label("agents.createAgent")) { session.open("/admin/agents/new") }
        } else {
            var selected by remember(path) { mutableStateOf("") }
            var mode by remember(path) { mutableStateOf("on_request") }
            ClientMarketingChoice(label("agents.chooseAgent"), selected, candidates.map {
                it.text("agentId") to it.clientMarketingLabel()
            }) { selected = it }
            ClientMarketingChoice(label("agents.newRole"), mode, modes) { mode = it }
            PageButton(label("agents.add"), selected.isNotEmpty() && actions.busy == null) {
                save(selected, "PUT", clientMarketingBody("mode" to mode))
                selected = ""
            }
        }
    }
}
