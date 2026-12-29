package works.nessie.chat

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import org.json.JSONObject

internal enum class AdminAgentSaving { Idle, Saving, Saved, Failed }

/** Why something was not even sent. */
internal class AdminAgentRefusal(val words: String) : Exception(words)

/** Saves an agent's settings by themselves: words after a short rest, everything else at once, one write at a time. */
internal class AdminAgentAutosave(
    private val form: AdminAgentForm, private var pendingRoles: Set<String>, private var fundingVersion: String,
) {
    private val session = form.session
    private var touched: Set<AdminAgentSetting> = emptySet()
    private var failed: Set<AdminAgentSetting> = emptySet()
    private var beforeProposal = AdminAgentDraft()
    private val personalDraft get() = form.draft.withoutProposals(form.proposed, beforeProposal)
    private var refused = AdminAgentDraft()
    private var rest: Job? = null
    private var sending = false
    private var sealing = false
    private var instructionsOpen = false

    /** Changes a setting because a person did. */
    fun edit(setting: AdminAgentSetting, resting: Boolean = false, change: (AdminAgentDraft) -> AdminAgentDraft) {
        form.draft = change(form.draft)
        form.proposed -= setting
        if (form.agent == null) return
        touched = touched + setting
        rest?.cancel()
        if (!resting) return flush()
        rest = form.scope.launch {
            delay(REST)
            flush()
        }
    }

    /**
     * A level that cannot think the way the last one did goes back to the usual amount. `lent` only once the
     * owner of that plan said yes to the whole team.
     */
    fun choose(option: AdminAgentOption, lent: Boolean = false) {
        if (option.disabled) return
        val offer = option.tier?.let { form.tiers?.offer(it) }
        val unfit = offer != null && form.draft.thinking !in AdminAgentThinking.offered(offer)
        if (unfit && form.agent != null) touched = touched + AdminAgentSetting.Thinking
        edit(AdminAgentSetting.Model) {
            val next = it.copy(model = option.key, lent = option.key.takeIf { lent })
            if (unfit) next.copy(thinking = AdminAgentThinking.Standard) else next
        }
    }

    fun flush() {
        rest?.cancel()
        rest = null
        if (form.agent == null || sending) return
        sending = true
        form.scope.launch {
            try {
                while (step()) Unit
            } finally {
                sending = false
            }
            if (form.saving != AdminAgentSaving.Saved) return@launch
            delay(SHOWN)
            if (form.saving == AdminAgentSaving.Saved) form.saving = AdminAgentSaving.Idle
        }
    }

    /** Leaving a section closes the version of the instructions that was being written in it. */
    fun seal() {
        sealing = true
        flush()
    }

    fun retry() {
        if (!form.canRetry) return
        for (setting in failed - touched) restorePersonal(setting, refused)
        touched = touched + failed
        failed = emptySet()
        form.problem = null
        form.saving = AdminAgentSaving.Idle
        flush()
    }

    /** Sends what differs. True when something went out, so there may be more by now. */
    private suspend fun step(): Boolean {
        val agent = form.agent ?: return false
        val draft = personalDraft
        var ready = touched
        if (draft.name.isBlank()) ready = ready - AdminAgentSetting.Name
        // Save context will choose this model again. A premature refusal hides its field.
        if (AdminAgentSetting.Model in ready && form.option(draft.model)?.requiresContextEntry == true) {
            ready -= AdminAgentSetting.Model
            touched -= AdminAgentSetting.Model
        }
        if (draft.model.provider == "executor/chatgpt" && draft.effort == AdminAgentEffort.Off.wire) {
            ready = ready - setOf(AdminAgentSetting.Model, AdminAgentSetting.Effort)
        }
        val next = draft.copy(
            name = draft.name.trim(), role = draft.role.trim().ifEmpty { "assistant" }, style = draft.style.trim(),
        )
        val changed = ready.filter {
            it.differs(next, form.stored) || it == AdminAgentSetting.Model && form.needsReselect
        }.toSet()
        touched = touched - ready
        if (changed.isEmpty() && !(sealing && instructionsOpen)) {
            sealing = false
            return false
        }
        form.saving = AdminAgentSaving.Saving
        form.problem = null
        return try {
            when {
                changed.isEmpty() -> {
                    sealing = false
                    session.put(AdminAgentPath.agent(agent.id), agentBody("instructionsVersion" to true))
                    instructionsOpen = false
                }
                form.modelOnly -> form.option(next.model)?.let { fund(agent, it) }
                else -> send(changed, next, agent)
            }
            form.saving = AdminAgentSaving.Saved
            form.revision++
            true
        } catch (gone: CancellationException) {
            throw gone
        } catch (error: Exception) {
            refuse(error, changed)
            false
        }
    }

    private suspend fun send(changed: Set<AdminAgentSetting>, next: AdminAgentDraft, agent: AdminAgentRecord) {
        val written = changed.any { it.isLongText }
        if (written && !form.instructionsReadable) {
            throw AdminAgentRefusal(session.adminText("agentPage.instructions.loadError"))
        }
        val body = mutableMapOf<String, Any?>()
        for (setting in changed) setting.write(next, body)
        var bound = form.binding
        val option = if (AdminAgentSetting.Model in changed) form.option(next.model) else null
        if (option != null) {
            bound = if (option.usesComputer) prepare(option, agent, lent = next.lent == option.key) else ""
            val tier = option.tier
            if (option.usesComputer) {
                if (bound != form.binding) body["localInferenceBindingId"] = bound
            } else if (tier != null) {
                body["modelTier"] = tier.wire
            } else {
                body["model"] = option.key.model
                body["provider"] = option.key.provider
                body["modelSubscriptionId"] = option.key.subscription.ifEmpty { null }
            }
        }
        if (body.isNotEmpty()) {
            session.put(AdminAgentPath.agent(agent.id), agentBody(*body.toList().toTypedArray()))
        }
        for (setting in changed) form.stored = setting.copied(next, form.stored)
        form.binding = bound
        if (option != null) form.needsReselect = false
        if (written) instructionsOpen = true
    }

    /** Asks a computer to hold a model for this agent, and returns what the agreement is called. */
    private suspend fun prepare(
        option: AdminAgentOption, agent: AdminAgentRecord, lent: Boolean = false,
    ): String {
        if (option.key.host.isEmpty() || option.key.digest.isEmpty()) {
            throw AdminAgentRefusal(
                session.adminText("settingsConnections.localInference.binding.modelUnavailable"),
            )
        }
        if (option.source == "local" && option.context == null) {
            throw AdminAgentRefusal(session.adminText("settingsConnections.localInference.context.required"))
        }
        return session.post(
            "/api/v1/inference/agents/" + segment(agent.id) + "/local-inference/prepare",
            agentBody(
                "hostId" to option.key.host, "manifestDigest" to option.key.digest, "modelName" to option.key.model,
                *(if (lent) arrayOf("ownPlanForTeam" to true) else emptyArray()),
            ),
        ).text("bindingId")
    }

    /** The model for a person's own conversations, which leaves everybody else's alone. */
    private suspend fun fund(agent: AdminAgentRecord, option: AdminAgentOption) {
        val funding = form.funding ?: return
        if (option.disabled) return
        val bound = if (option.usesComputer) prepare(option, agent) else ""
        val tier = option.tier
        val named = mapOf("model" to option.key.model, "provider" to option.key.provider)
        val selection = when {
            option.key.subscription.isNotEmpty() -> named + ("subscriptionId" to option.key.subscription)
            bound.isNotEmpty() -> named + ("localInferenceBindingId" to bound)
            agent.builtIn && tier != null && tier != AdminAgentForm.sharedTier(agent, funding) ->
                mapOf("modelTier" to tier.wire)
            else -> null
        }
        if (selection == null && !(agent.builtIn && funding.optBoolean("canRevoke"))) return
        val body = agentBody("expectedVersion" to fundingVersion.ifEmpty { null }, "selection" to selection)
        val saved = session.put(fundingPath(agent), body)
        fundingVersion = saved.text("version")
        form.funding = saved
        form.stored = form.stored.copy(model = option.key)
        form.binding = bound
        form.needsReselect = false
    }

    private suspend fun refuse(error: Exception, changed: Set<AdminAgentSetting>) {
        failed = changed + touched
        refused = personalDraft
        touched = emptySet()
        sealing = false
        for (setting in failed) if (!setting.isLongText) restorePersonal(setting, form.stored)
        val conflict = error.agentStatus == 409 && error.agentCode in setOf(PENDING, STALE)
        form.canRetry = !conflict
        form.problem = when {
            conflict && error.agentCode == PENDING -> session.adminText("agentPage.instructions.pendingSave")
            conflict -> session.adminText("agentPage.instructions.changed")
            error is AdminAgentRefusal -> error.words
            else -> session.errorMessage(error, session.adminText("agentPage.errors.saveFailed"))
        }
        if (conflict) form.staleDocuments++
        if (form.modelOnly) reloadFunding()
        form.saving = AdminAgentSaving.Failed
    }

    /** After a refused choice the page shows the one that really applies, and says when somebody else made it. */
    private suspend fun reloadFunding() {
        val agent = form.agent ?: return
        val next = try {
            session.get(fundingPath(agent))
        } catch (gone: CancellationException) {
            throw gone
        } catch (_: Exception) {
            return
        }
        val changed = next.text("version") != fundingVersion
        fundingVersion = next.text("version")
        form.funding = next
        form.binding = next.text("currentLocalBindingId")
        form.stored = form.stored.copy(model = AdminAgentForm.modelOf(agent, next))
        form.draft = form.draft.copy(model = form.stored.model)
        if (!changed) return
        form.problem = session.adminText("common.autosave.conflict")
        form.canRetry = false
    }

    val removesComputerModel: Boolean
        get() = form.teamAgent && !form.modelOnly && form.binding.isNotEmpty()

    /** Takes a model off a computer somebody else owns. The agent stops until it has another. */
    suspend fun removeComputerModel() {
        val agent = form.agent ?: return
        session.put(AdminAgentPath.agent(agent.id), agentBody("localInferenceBindingId" to null))
        form.binding = ""
        form.stored = form.stored.copy(model = AdminAgentModelKey(provider = "local/ollama"))
        form.draft = form.draft.copy(model = form.stored.model)
        form.proposed -= AdminAgentSetting.Model
        form.revision++
    }

    /** Takes over instructions whose waiting draft somebody has since decided about. */
    fun adopt(documents: JSONObject) {
        val waiting = AdminAgentForm.pending(documents)
        val resolved = pendingRoles - waiting
        pendingRoles = waiting
        for (file in documents.rows("coreDocuments")) {
            if (file.text("role") !in resolved) continue
            val words = file.text("markdown")
            val identity = file.text("role") == "identity"
            val setting = if (identity) AdminAgentSetting.Instructions else AdminAgentSetting.Style
            form.draft = if (identity) form.draft.copy(instructions = words) else form.draft.copy(style = words)
            form.stored = setting.copied(form.draft, form.stored)
            touched = touched - setting
            form.proposed -= setting
            if (setting !in failed) continue
            failed = failed - setting
            if (failed.isEmpty()) {
                form.problem = null
                form.saving = AdminAgentSaving.Idle
            }
        }
    }

    // What the assistant may do to the form. On an existing agent it only proposes.

    private fun restorePersonal(setting: AdminAgentSetting, source: AdminAgentDraft) {
        if (setting in form.proposed) beforeProposal = setting.copied(source, beforeProposal)
        else form.draft = setting.copied(source, form.draft)
    }

    val proposal: List<AdminAgentSetting>
        get() = AdminAgentSetting.entries.filter { it in form.proposed && it.differs(form.draft, beforeProposal) }

    fun apply() {
        touched = touched + proposal
        form.proposed = emptySet()
        flush()
    }

    fun discard() {
        form.draft = personalDraft
        form.proposed = emptySet()
    }

    private fun propose(setting: AdminAgentSetting, draft: AdminAgentDraft) {
        if (form.agent != null && setting !in form.proposed) {
            beforeProposal = setting.copied(form.draft, beforeProposal)
        }
        form.draft = draft
        if (form.agent != null) form.proposed += setting
    }

    fun take(tool: String, args: JSONObject) {
        val draft = form.draft
        when (tool) {
            "set_name" -> propose(AdminAgentSetting.Name, draft.copy(name = args.text("name")))
            "set_role" -> propose(AdminAgentSetting.Role, draft.copy(role = args.text("role")))
            "set_system_prompt" ->
                propose(AdminAgentSetting.Instructions, draft.copy(instructions = args.text("content")))
            "set_model" -> {
                val option = form.option(AdminAgentModelKey(args.text("model"), args.text("provider")))
                if (option?.disabled != false) return
                propose(AdminAgentSetting.Model, draft.copy(model = option.key, lent = null))
            }
            "toggle_tool" -> toggle(args.text("toolId"), args.optBoolean("enabled"))
            "batch_toggle_tools" ->
                for (row in args.rows("tools")) toggle(row.text("toolId"), row.optBoolean("enabled"))
            "set_tool_selection" -> selectTools(args.agentTexts("toolIds"))
        }
    }

    fun toggle(key: String, on: Boolean) {
        if (key.isEmpty()) return
        if (form.agent == null) form.draft = form.draft.copy(tools = form.draft.tools + (key to on))
        else form.proposedTools += key to on
    }

    /** Exactly these tools. A list with a tool nobody knows is not followed at all. */
    private fun selectTools(keys: List<String>) {
        if (form.agent != null) {
            form.proposedTools = emptyMap()
            form.pendingToolSelection = keys.toSet()
            return
        }
        val known = form.toolCatalog?.tools.orEmpty().map { it.key }
        if (!known.containsAll(keys)) return
        form.draft = form.draft.copy(tools = form.draft.tools + known.associateWith { it in keys })
    }

    companion object {
        private const val REST = 800L
        private const val SHOWN = 2_000L
        private const val PENDING = "AGENT_CORE_DRAFT_PENDING"
        private const val STALE = "AGENT_CORE_STALE"

        fun fundingPath(agent: AdminAgentRecord): String = AdminAgentPath.query(
            AdminAgentPath.agent(agent.id, "/model-funding"), "teamId" to agent.value.text("teamId"),
        )
    }
}
