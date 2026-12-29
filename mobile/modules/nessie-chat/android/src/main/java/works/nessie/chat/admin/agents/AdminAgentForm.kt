package works.nessie.chat

import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.MainScope
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.launch
import org.json.JSONObject

/** A level a person may pick at a glance, with what it would run on. */
internal class AdminAgentLevel(val option: AdminAgentOption, val offer: JSONObject)

/** The settings of one agent, new or existing: what they are, what may be chosen, and where the assistant writes. */
internal class AdminAgentForm(
    val session: AdminSession,
    /** The agent being changed, or null while one is being made. */
    val agent: AdminAgentRecord? = null,
    /** Everybody may choose the model their own conversations use, also of an agent they may not change. */
    val modelOnly: Boolean = false,
    funding: JSONObject? = null,
    documents: JSONObject = JSONObject(),
    val instructionsReadable: Boolean = true,
) {
    private var current by mutableStateOf(
        if (agent == null) kept[session.viewer.teamId] ?: AdminAgentDraft()
        else AdminAgentDraft.of(
            agent, documents, if (modelOnly) modelOf(agent, funding) else AdminAgentModelKey.of(agent),
        ),
    )
    var draft: AdminAgentDraft
        get() = current
        set(value) {
            current = value
            if (agent == null) kept[session.viewer.teamId] = value
        }

    /** What the assistant changed and nobody has agreed to yet. */
    var proposed by mutableStateOf<Set<AdminAgentSetting>>(emptySet())
    var proposedTools by mutableStateOf<Map<String, Boolean>>(emptyMap())
    var pendingToolSelection by mutableStateOf<Set<String>?>(null)
    var funding by mutableStateOf(funding)
    var needsReselect by mutableStateOf(false)
    var tiers by mutableStateOf<AdminAgentTiers?>(null)
        private set
    var toolCatalog by mutableStateOf<AdminAgentToolCatalog?>(null)
        private set
    var toolProblem by mutableStateOf<String?>(null)
        private set
    var organizationModels by mutableStateOf(false)
        private set
    private var tiersSettled by mutableStateOf(false)
    var retryingLevels by mutableStateOf(false)
        private set
    var retryingCatalogue by mutableStateOf(false)
        private set
    private var catalogueSettled by mutableStateOf(false)
    private var modelProblem by mutableStateOf<String?>(null)
    private var catalogue by mutableStateOf<List<AdminAgentOption>>(emptyList())
    private var owned by mutableStateOf<List<AdminAgentOption>>(emptyList())
    private enum class PrivateRead { Loading, Ready, Failed }
    private var privateRead by mutableStateOf(PrivateRead.Loading)
    var privateModelRetry by mutableIntStateOf(0)

    // What saving needs to remember between two writes.
    /** Outlives the page, so leaving it still sends what was typed last. */
    val scope: CoroutineScope = MainScope()
    var saving by mutableStateOf(AdminAgentSaving.Idle)
    var problem by mutableStateOf<String?>(null)
    var canRetry by mutableStateOf(true)
    /** Raised when something was saved, so the page reads the agent again. */
    var revision by mutableIntStateOf(0)
    /** Raised when somebody else wrote the instructions meanwhile. */
    var staleDocuments by mutableIntStateOf(0)
    var stored by mutableStateOf(current)
    var binding by mutableStateOf(
        if (modelOnly) funding?.text("currentLocalBindingId").orEmpty() else agent?.localBinding.orEmpty(),
    )
    val save = AdminAgentAutosave(this, pending(documents), funding?.text("version").orEmpty())

    private val privateCreate: Boolean get() = agent == null && !draft.shared
    val teamAgent: Boolean
        get() = if (agent == null) draft.shared else !agent.builtIn && !agent.isPrivate
    /** Whether choosing this lends the owner's own plan to the whole team, which they are asked about first. */
    fun lends(option: AdminAgentOption): Boolean = teamAgent && option.ownCodex

    /** Chosen while the new agent was private, then shared: that choice was no yes to the whole team. */
    val awaitsLending: Boolean
        get() = agent == null && selected.let { it != null && lends(it) && draft.lent != it.key }
    val storedTier: AdminAgentTier?
        get() = agent?.takeIf { it.provider.isEmpty() }?.let { AdminAgentTier.of(it.value.text("modelTier")) }
    val personalPlan: Boolean get() = draft.model.provider == "executor/chatgpt"
    val privateModelsFailed: Boolean get() = privateCreate && privateRead == PrivateRead.Failed
    val catalogueFailure: String? get() = if (!privateCreate && catalogue.isEmpty()) modelProblem else null
    val modelListUnread: Boolean
        get() = if (privateCreate) privateRead != PrivateRead.Ready else !catalogueSettled || catalogueFailure != null
    val loadingModels: Boolean
        get() {
            val waiting = if (privateCreate) privateRead == PrivateRead.Loading else !catalogueSettled
            return !tiersSettled || waiting && options.isEmpty()
        }
    val noTierOffered: Boolean get() = tiersSettled && tiers?.offers?.isEmpty() == true
    val selected: AdminAgentOption? get() = option(draft.model)

    /** The level the thinking choice applies to. */
    val thinkingOffer: JSONObject?
        get() = if (modelOnly) null else selected?.tier?.let { tiers?.offer(it) }

    /** The levels a person may pick at a glance. */
    val levels: List<AdminAgentLevel>
        get() = if (modelOnly) emptyList() else options.mapNotNull { option ->
            val offer = option.tier?.let { tiers?.offer(it) }
            if (offer == null || option.disabled && !option.isRestricted) null else AdminAgentLevel(option, offer)
        }

    val options: List<AdminAgentOption> by derivedStateOf { offered() }

    private fun offered(): List<AdminAgentOption> {
        val levels = tiers?.options(session, storedTier).orEmpty()
        var all = catalogue + levels
        if (privateCreate) {
            fun name(key: AdminAgentModelKey) =
                Triple(key.provider, key.model, key.host.ifEmpty { key.subscription })
            val known = owned.map { name(it.key) }.toSet()
            all = owned + catalogue.filter { name(it.key) !in known } + levels
        }
        if (modelOnly) all = funded(all)
        if (!teamAgent) return all
        return all.filter { option ->
            when {
                option.key.subscription.isNotEmpty() || option.source in personalSources -> false
                option.cli.isNotEmpty() -> !modelOnly && (option.teamCodex || option.ownCodex)
                else -> agent != null || !option.usesComputer
            }
        }
    }

    /** In the order they are offered: a person's own plans, their computers, the levels, and the one it has now. */
    val rows: List<AdminAgentOption>
        get() {
            val (listed, others) = options.partition { !it.disabled || it.isRestricted }
            return listOf("subscription", "personal_plan", "local", "ledger")
                .flatMap { source -> listed.filter { it.source == source } } + others
        }

    private fun funded(all: List<AdminAgentOption>): List<AdminAgentOption> {
        val personal = all.filter { it.source in personalSources }
        if (agent == null || agent.builtIn) {
            val given = funding
            val chosen = given != null && (given.agentHolds("current") || given.text("currentTier").isNotEmpty())
            val fixed = chosen && given?.optBoolean("canRevoke") != true
            val levels = all.filter { it.tier != null }.map { option ->
                if (agent != null && option.tier == sharedTier(agent, given)) option.copy(disabled = fixed)
                else option
            }
            return personal + all.filter { it.source == "local" } + levels
        }
        val now = AdminAgentModelKey.of(agent)
        return personal + all
            .filter { it.source !in personalSources && it.key.model == now.model && it.key.provider == now.provider }
            .map { it.copy(disabled = true) }
    }

    fun option(key: AdminAgentModelKey): AdminAgentOption? {
        val matches = options.filter { it.key.model == key.model && it.key.provider == key.provider }
        val saved = agent?.localBinding.orEmpty()
        return when {
            key.host.isNotEmpty() -> matches.firstOrNull {
                it.key.host == key.host && (key.digest.isEmpty() || it.key.digest == key.digest)
            }
            key.subscription.isNotEmpty() -> matches.firstOrNull { it.key.subscription == key.subscription }
            saved.isNotEmpty() && matches.any { it.usesComputer } -> matches.firstOrNull { it.localBinding == saved }
            else -> matches.firstOrNull()
        }
    }

    /** What stopped the models from being offered, when that leaves nothing to choose. */
    val fundingRefusal: String?
        get() = if (modelOnly && funding == null) session.adminText("settingsConnections.funding.failed") else null

    /** Apply the accepted window to both catalogues without bringing back a model the person left. */
    fun entered(key: AdminAgentModelKey, tokens: Int) {
        fun updated(option: AdminAgentOption) = if (option.key == key && option.needsContext) {
            option.copy(context = tokens, contextSource = "entered")
        } else option
        catalogue = catalogue.map(::updated)
        owned = owned.map(::updated)
        val current = selected ?: return
        if (current.key != key || !current.needsContext || current.disabled) return
        needsReselect = agent != null
        save.choose(current)
    }

    suspend fun loadModels() {
        coroutineScope {
            launch { loadCatalogue() }
            launch { loadTiers() }
            launch {
                val answer = attempt { session.get("/api/v1/identity/organizations/current") }
                organizationModels = answer?.obj("administration")?.text("status") == "allowed"
            }
        }
        presetModel()
        checkComputer()
    }

    private suspend fun loadCatalogue() {
        val path = AdminAgentPath.query("/api/v1/agents/models", "agentId" to agent?.id.orEmpty())
        try {
            catalogue = models(session.envelope(path))
            modelProblem = null
        } catch (gone: CancellationException) {
            throw gone
        } catch (error: Exception) {
            modelProblem = modelWords(error)
        }
        catalogueSettled = true
    }

    suspend fun retryCatalogue() {
        if (catalogueFailure == null || retryingCatalogue) return
        retryingCatalogue = true
        try {
            loadCatalogue()
            checkComputer()
        } finally {
            retryingCatalogue = false
        }
    }

    private suspend fun loadTiers() {
        val path = AdminAgentPath.query("/api/v1/inference/tiers", "agentId" to agent?.id.orEmpty())
        attempt { session.get(path) }?.let { tiers = AdminAgentTiers(it) }
        tiersSettled = true
    }

    suspend fun retryLevels() {
        if (tiers != null || !tiersSettled || retryingLevels) return
        retryingLevels = true
        try {
            loadTiers()
            presetModel()
        } finally {
            retryingLevels = false
        }
    }

    /** The models only their owner may use, for an agent only its owner will see. */
    suspend fun loadOwned() {
        if (!privateCreate || owned.isNotEmpty()) return
        privateRead = PrivateRead.Loading
        val answer = attempt { session.envelope("/api/v1/agents/models?scope=private_create") }
        if (answer == null) {
            privateRead = PrivateRead.Failed
            return
        }
        owned = models(answer)
        privateRead = PrivateRead.Ready
    }

    private fun models(answer: JSONObject): List<AdminAgentOption> =
        answer.rows("data").map { AdminAgentOption.of(session, it) }.filter { it.source != "ledger" }

    /** The tools a new agent can be given from the start. */
    suspend fun loadTools() {
        toolProblem = null
        val admin = session.viewer.isOwnerOrAdmin
        try {
            toolCatalog = coroutineScope {
                val builtIns = async { session.envelope("/api/v1/integrations/tools").rows("data") }
                val registry = async {
                    if (admin) session.envelope("/api/v1/integrations/mcp/tools").rows("data") else emptyList()
                }
                AdminAgentToolCatalog.shared(session, builtIns.await(), registry.await(), admin)
            }
        } catch (gone: CancellationException) {
            throw gone
        } catch (error: Exception) {
            toolProblem = session.errorMessage(error, session.adminText("agents.designer.tools.loadFailed"))
        }
    }

    private fun presetModel() {
        val preset = tiers?.preset
        if (agent != null || !draft.model.isEmpty || !tiersSettled || preset == null) return
        val level = rows.firstOrNull { it.tier == preset && !it.disabled } ?: return
        draft = draft.copy(model = level.key)
    }

    /** A model on somebody's computer can need choosing again after that computer changed. */
    private suspend fun checkComputer() {
        val chosen = selected
        if (agent == null || chosen == null || !chosen.usesComputer) return
        val reason = attempt { session.get(AdminAgentPath.agent(agent.id, "/availability")) }?.text("reason")
        if (selected?.key != chosen.key) return
        needsReselect = reason == "needs_reauthorization" ||
            (chosen.teamCodex || chosen.ownCodex) && reason == "policy_denied"
    }

    private fun modelWords(error: Exception): String = when (error.agentCode) {
        "LEDGER_MODEL_CATALOG_INVALID_RESPONSE" -> session.adminText("agentPage.errors.modelsUnreadable")
        "LEDGER_MODEL_CATALOG_REQUEST_FAILED" -> session.adminText("agentPage.errors.modelsUnreachable")
        "LEDGER_MODEL_CATALOG_UNCONFIGURED" -> session.adminText("agentPage.errors.modelsUnconfigured")
        else -> session.errorMessage(error, session.adminText("agentPage.errors.modelsLoadFailed"))
    }

    fun startOver() {
        draft = AdminAgentDraft()
        presetModel()
    }

    fun forgetKept() {
        kept.remove(session.viewer.teamId)
    }

    // Making the agent.

    val waitingForTools: Boolean get() = toolCatalog == null && draft.tools.isNotEmpty()

    val blocker: String?
        get() {
            val nameless = draft.name.isBlank()
            val modelless = selected == null || awaitsLending
            return when {
                waitingForTools -> toolProblem ?: session.adminText("agents.designer.tools.loading")
                personalPlan && draft.effort == AdminAgentEffort.Off.wire ->
                    session.adminText("agentPage.config.personalEffortRequired")
                selected?.requiresContextEntry == true ->
                    session.adminText("settingsConnections.localInference.context.required")
                nameless && modelless ->
                    session.adminText("agents.designer.saveBlocked.create.nameAndModel")
                nameless -> session.adminText("agents.designer.saveBlocked.create.name")
                modelless -> session.adminText("agents.designer.saveBlocked.create.model")
                else -> null
            }
        }

    fun body(picture: String): JSONObject? {
        val model = selected ?: return null
        if (blocker != null) return null
        val body = mutableMapOf<String, Any?>(
            "name" to draft.name.trim(), "effort" to draft.effort, "contextStrategy" to draft.context,
            "todosEnabled" to draft.todos, "visibility" to if (draft.shared) "team" else "private",
            "role" to draft.role.trim().ifEmpty { "assistant" },
            "speakingStyle" to draft.style.trim().ifEmpty { null }, "voiceName" to draft.voice.ifEmpty { null },
        )
        if (picture.isNotEmpty()) body["avatarAttachmentId"] = picture
        if (draft.instructions.isNotBlank()) body["systemPrompt"] = draft.instructions.trim()
        val policy = AdminAgentToolPolicy.forCreation(toolCatalog, draft.tools) ?: return null
        if (policy.isNotEmpty()) body["toolPolicy"] = policy
        val tier = model.tier
        if (model.usesComputer) {
            val lent = lends(model) && draft.lent == model.key
            val mayHold = privateCreate || model.teamCodex || lent
            if (!mayHold || model.key.host.isEmpty() || model.key.digest.isEmpty()) return null
            body["executorModelSelection"] = mapOf(
                "hostId" to model.key.host, "modelName" to model.key.model, "manifestDigest" to model.key.digest,
            ) + if (lent) mapOf("ownPlanForTeam" to true) else emptyMap()
        } else if (tier != null) {
            val fits = thinkingOffer?.let { draft.thinking in AdminAgentThinking.offered(it) } == true
            body["modelTier"] = tier.wire
            body["thinking"] = if (fits) draft.thinking.stored else null
        } else {
            body["model"] = model.key.model
            body["provider"] = model.key.provider
            body["modelSubscriptionId"] = model.key.subscription.ifEmpty { null }
        }
        return agentBody(*body.toList().toTypedArray())
    }

    companion object {
        private val personalSources = setOf("subscription", "personal_plan")

        /** A new agent somebody has begun, kept while they look at something else. */
        private val kept = mutableMapOf<String, AdminAgentDraft>()

        /** The files whose newer draft somebody still has to decide about. */
        fun pending(documents: JSONObject): Set<String> {
            val core = documents.obj("core")
            if (core.text("state") != "draft_pending") return emptySet()
            return core.rows("files").map { it.text("role") }.toSet()
        }

        /** The model a person's own conversations with the agent use. */
        fun modelOf(agent: AdminAgentRecord, funding: JSONObject?): AdminAgentModelKey {
            funding?.optJSONObject("current")?.let { return AdminAgentModelKey.of(it) }
            val own = funding?.text("currentTier")?.let { AdminAgentTier.of(it) }
            return when {
                own != null -> AdminAgentModelKey.of(own)
                agent.builtIn -> AdminAgentModelKey.of(sharedTier(agent, funding))
                else -> AdminAgentModelKey.of(agent)
            }
        }

        fun sharedTier(agent: AdminAgentRecord, funding: JSONObject?): AdminAgentTier =
            funding?.text("sharedTier")?.let { AdminAgentTier.of(it) }
                ?: AdminAgentTier.of(agent.value.text("modelTier")) ?: AdminAgentTier.usual

        /** A read the page can do without. */
        private suspend fun <T> attempt(read: suspend () -> T): T? = try {
            read()
        } catch (gone: CancellationException) {
            throw gone
        } catch (_: Exception) {
            null
        }
    }
}
