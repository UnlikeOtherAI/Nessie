package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

/** The roles this kind of channel may give an agent, as the web's agent-mode-policy.ts. */
internal fun accountsAgentModes(provider: String) = when (provider) {
    "apple_business" -> listOf("read", "on_request")
    "email" -> listOf("read", "on_request", "draft")
    else -> listOf("read", "on_request", "draft", "auto")
}

/** A refusal in words, naming the agent already answering where the server does. */
private fun accountsAgentRefusal(session: PageSession, error: Exception): String {
    fun label(key: String, vararg args: Pair<String, Any?>) = clientsAccountsCopy(session, "agents.$key", *args)
    return when (error.serverCode) {
        "RESPONDER_EXISTS" -> {
            val name = (error as? PageFailure)?.details?.text("agentName").orEmpty()
            if (name.isEmpty()) label("responderExistsUnnamed") else label("responderExists", "agent" to name)
        }
        "AGENT_NOT_ELIGIBLE" -> label("notEligible")
        "AGENT_ACCESS_UNAVAILABLE" -> label("accessUnavailable")
        else -> label("changeError")
    }
}

private fun PageActions.saveAgent(
    session: PageSession, path: String, method: String, body: JSONObject, done: () -> Unit = {},
) {
    submitRecovering("agent", { accountsAgentRefusal(session, it) }) {
        session.exchange(path, method, body)
        done()
        refresh()
    }
}

@Composable
internal fun ClientsAccountAgents(session: PageSession, endpoint: JSONObject, actions: PageActions) {
    fun label(key: String, vararg args: Pair<String, Any?>) = clientsAccountsCopy(session, key, *args)
    val path = "$clientsAccountsApi/${segment(endpoint.id)}"
    val email = endpoint.text("provider") == "email"
    val read = readPage("$path/agents", actions.version) {
        session.get("$path/agents").rows("agents") to session.get("$path/agent-candidates").rows("agents")
    }
    val recruits = readPage("$path/recruits", actions.version) {
        clientsAccountOptional { session.get("/api/v1/agents/recruits").rows("recruits") }.orEmpty()
    }
    NessieSection(title = label("agents.title")) {
        PageNote(label(if (email) "agents.emailIntro" else "agents.intro",
            "label" to endpoint.clientMarketingLabel()))
        if (read.failed) NessieErrorState(label("agents.error"), onRetry = actions::refresh)
        val (agents, candidates) = read.value ?: return@NessieSection
        if (agents.isEmpty()) PageNote(label("agents.empty"))
        for (agent in agents) key(agent.text("agentId")) { AccountsAgentRow(session, endpoint, agent, actions) }
        // Nobody drafts or replies here yet: Nessie's recruit is one way to change that.
        val answering = agents.any { it.text("mode") in listOf("draft", "auto") }
        val hireable = recruits.value.orEmpty().any { it.optBoolean("canHire") && it.text("hiredAgentId").isEmpty() }
        AccountsAgentAdd(session, endpoint, candidates, actions)
        if (!answering && hireable) PageButton(label("recruits.doorway.hireSalesDirector")) {
            session.open("/admin/agent-store?forChannel=${segment(endpoint.id)}")
        }
    }
}

@Composable
private fun AccountsAgentRow(session: PageSession, endpoint: JSONObject, agent: JSONObject, actions: PageActions) {
    fun label(key: String, vararg args: Pair<String, Any?>) = clientsAccountsCopy(session, key, *args)
    val provider = endpoint.text("provider")
    val email = provider == "email"
    val id = segment(agent.text("agentId"))
    val path = "$clientsAccountsApi/${segment(endpoint.id)}/agents/$id"
    val mode = agent.text("mode").let { if (email && it == "auto") "draft" else it }
    val name = agent.clientMarketingLabel()
    val prefix = if (email) "agents.emailMode" else "agents.mode"
    fun save(vararg values: Pair<String, Any?>) = actions.saveAgent(session, path, "PUT", clientMarketingBody(*values))
    ClientMarketingLink(name, label("visibility.${agent.text("visibility")}")) { session.open("/admin/agents/$id") }
    ClientMarketingChoice(label("agents.roleFor", "agent" to name), mode,
        accountsAgentModes(provider).map { it to label("${prefix}s.$it") }) { save("mode" to it) }
    PageNote(label("${prefix}Help.$mode"))
    if (mode == "auto" || mode == "draft") {
        var text by remember(agent.text("instructions")) { mutableStateOf(agent.text("instructions")) }
        AccountsField(label("agents.instructions.label"), text, { text = it.take(4000) },
            help = label("agents.instructions.help"), placeholder = label("agents.instructions.placeholder"),
            multiline = true)
        if (text != agent.text("instructions")) PageButton(label("common.save"), actions.busy == null) {
            save("mode" to mode, "instructions" to text)
        }
        if (email) AccountsAgentQuestion(session, agent, name, actions) { channel ->
            save("mode" to mode, "questionChannelId" to channel)
        }
    }
    if (!agent.optBoolean("authorized")) {
        AccountsWarning(label("agents.unauthorized"))
        PageButton(label("agents.reauthorize"), actions.busy == null) { save("mode" to mode) }
    }
    PageButton(label("accounts.remove") + " · " + name, actions.busy == null) {
        actions.saveAgent(session, path, "DELETE", clientMarketingBody("remove" to true))
    }
}

@Composable
private fun AccountsAgentQuestion(
    session: PageSession, agent: JSONObject, name: String, actions: PageActions, choose: (String?) -> Unit,
) {
    fun label(key: String, vararg args: Pair<String, Any?>) = clientsAccountsCopy(session, "agents.$key", *args)
    val chosen = agent.text("questionChannelId")
    val channels = agent.rows("questionChannels")
    val gone = chosen.isNotEmpty() && channels.none { it.id == chosen }
    ClientMarketingChoice(label("questionChannelFor", "agent" to name), chosen,
        listOf("" to label("questionOff")) +
            (if (gone) listOf(chosen to label("questionUnavailable")) else emptyList()) +
            channels.map { it.id to it.text("project") + " · " + it.clientMarketingLabel() },
    ) { choose(it.ifEmpty { null }) }
    PageNote(label("questionHelp"))
    if (agent.text("questionToolPolicy") == "disabled") {
        AccountsWarning(label("questionToolDisabled"))
        PageButton(label("questionTools")) {
            session.open("/admin/agents/${segment(agent.text("agentId"))}?tab=access")
        }
    }
    if (chosen.isNotEmpty()) PageButton(label("questionOpen")) { session.open("/channels/${segment(chosen)}") }
}

@Composable
private fun AccountsAgentAdd(
    session: PageSession, endpoint: JSONObject, candidates: List<JSONObject>, actions: PageActions,
) {
    fun label(key: String) = clientsAccountsCopy(session, key)
    val provider = endpoint.text("provider")
    val prefix = if (provider == "email") "agents.emailMode" else "agents.mode"
    if (candidates.isEmpty()) {
        PageNote(label("agents.noCandidates"))
        PageButton(label("agents.createAgent")) { session.open("/admin/agents/new") }
        return
    }
    val hired = session.uri.getQueryParameter("hired").orEmpty()
    // Offer the new agent in the picker; the person still chooses its role and presses Add.
    var selected by remember(endpoint.id) {
        mutableStateOf(hired.takeIf { id -> candidates.any { it.text("agentId") == id } }.orEmpty())
    }
    var mode by remember(endpoint.id) { mutableStateOf("on_request") }
    if (hired.isNotEmpty() && selected == hired) PageNote(label("recruits.doorway.hiredOnChannel"))
    ClientMarketingChoice(label("agents.chooseAgent"), selected, candidates.map {
        it.text("agentId") to it.clientMarketingLabel() + " — " + label("visibility.${it.text("visibility")}")
    }) { selected = it }
    ClientMarketingChoice(label("agents.newRole"), mode,
        accountsAgentModes(provider).map { it to label("${prefix}s.$it") }) { mode = it }
    PageNote(label("${prefix}Help.$mode"))
    PageButton(label("agents.add"), selected.isNotEmpty() && actions.busy == null) {
        actions.saveAgent(session, "$clientsAccountsApi/${segment(endpoint.id)}/agents/${segment(selected)}", "PUT",
            clientMarketingBody("mode" to mode)) { selected = "" }
    }
}
