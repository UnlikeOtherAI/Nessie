package works.nessie.chat

import org.json.JSONObject

/** A level of the organisation's models, from the cheapest to the most capable. */
internal enum class AdminAgentTier(val wire: String) {
    Low("low"), Medium("medium"), High("high"), XHigh("xhigh"), Max("max"), Ultra("ultra");

    fun title(session: AdminSession): String = when (this) {
        Low -> session.adminText("modelTiers.tiers.low.name")
        Medium -> session.adminText("modelTiers.tiers.medium.name")
        High -> session.adminText("modelTiers.tiers.high.name")
        XHigh -> session.adminText("modelTiers.tiers.xhigh.name")
        Max -> session.adminText("modelTiers.tiers.max.name")
        Ultra -> session.adminText("modelTiers.tiers.ultra.name")
    }

    fun purpose(session: AdminSession): String = when (this) {
        Low -> session.adminText("modelTiers.tiers.low.description")
        Medium -> session.adminText("modelTiers.tiers.medium.description")
        High -> session.adminText("modelTiers.tiers.high.description")
        XHigh -> session.adminText("modelTiers.tiers.xhigh.description")
        Max -> session.adminText("modelTiers.tiers.max.description")
        Ultra -> session.adminText("modelTiers.tiers.ultra.description")
    }

    companion object {
        /** The provider a level is chosen under, in place of a model's own. */
        const val PROVIDER = "nessie/tier"
        val usual = Medium

        fun of(wire: String): AdminAgentTier? = entries.firstOrNull { it.wire == wire }
    }
}

/** Which model a form or an agent points at. */
internal data class AdminAgentModelKey(
    val model: String = "", val provider: String = "", val subscription: String = "",
    val host: String = "", val digest: String = "",
) {
    val isEmpty: Boolean get() = model.isEmpty() && provider.isEmpty()
    val tier: AdminAgentTier? get() = if (provider == AdminAgentTier.PROVIDER) AdminAgentTier.of(model) else null

    companion object {
        /** The model an agent's own record names, or its level when it names none. */
        fun of(agent: AdminAgentRecord): AdminAgentModelKey {
            if (agent.provider.isNotEmpty()) {
                return AdminAgentModelKey(
                    agent.value.text("model"), agent.provider, agent.value.text("modelSubscriptionId"),
                )
            }
            return of(AdminAgentTier.of(agent.value.text("modelTier")) ?: AdminAgentTier.usual)
        }

        fun of(tier: AdminAgentTier): AdminAgentModelKey = AdminAgentModelKey(tier.wire, AdminAgentTier.PROVIDER)

        /** A choice as the API writes one. */
        fun of(value: JSONObject): AdminAgentModelKey = AdminAgentModelKey(
            value.text("model"), value.text("provider"), value.text("modelSubscriptionId"),
            value.text("localInferenceHostId"), value.text("localManifestDigest"),
        )
    }
}

/** One model or level a person may choose, and what it is called. */
internal data class AdminAgentOption(
    val key: AdminAgentModelKey,
    val name: String,
    val providerName: String,
    val note: String = "",
    val account: String = "",
    val source: String = "ledger",
    val cli: String = "",
    val computer: String = "",
    val localBinding: String = "",
    val teamCodex: Boolean = false,
    /** The person's own Codex sign-in, which they may lend to a team agent of theirs. */
    val ownCodex: Boolean = false,
    val disabled: Boolean = false,
    val availability: String = "",
    val fundingTeam: String = "",
    val fundingOwner: String = "",
    /** The model's context window, when somebody or its computer has said it. */
    val context: Int? = null,
    val contextSource: String = "",
) {
    val tier: AdminAgentTier? get() = key.tier
    val usesComputer: Boolean get() = source == "local" || source == "personal_plan"
    val isRestricted: Boolean get() = tier != null && disabled && availability == "unavailable"

    /** A local model whose computer did not say how much it can hold: somebody enters it. */
    val needsContext: Boolean get() = source == "local" && contextSource != "reported" && cli.isEmpty()
    val requiresContextEntry: Boolean
        get() = needsContext && context == null && key.host.isNotEmpty() && key.digest.isNotEmpty()

    private val funding: String
        get() = if (fundingTeam.isNotEmpty() && fundingOwner.isNotEmpty()) "$fundingTeam ($fundingOwner)"
        else fundingOwner

    /** The model with whose it is, as the chosen value says it. */
    fun label(session: AdminSession): String {
        if (tier != null) return name
        if (cli.isNotEmpty()) {
            return session.adminText(
                "settingsConnections.localInference.cli.option", "engine" to name, "computer" to computer,
            )
        }
        val words = when {
            source == "subscription" && fundingOwner.isNotEmpty() -> providerName
            source == "personal_plan" -> name
            name == key.model -> key.model
            else -> "$name (${key.model})"
        }
        return if (funding.isEmpty()) words else "$words — $funding"
    }

    /** The same in a list, where the model's id has a line of its own. */
    fun title(session: AdminSession): String {
        if (tier != null || cli.isNotEmpty()) return label(session)
        val words = if (source == "subscription" && fundingOwner.isNotEmpty()) providerName else name
        return if (funding.isEmpty()) words else "$words — $funding"
    }

    fun detail(session: AdminSession): String {
        if (tier != null || source == "personal_plan") return providerName
        val engine = AdminAgentCli.of(cli)
        if (engine != null) {
            return session.adminText(
                "settingsConnections.localInference.cli.optionSubtitle", "vendor" to engine.vendor,
            )
        }
        val model = key.model.takeIf { source == "subscription" || name != key.model }
        return agentJoined(model, note, account, separator = " — ").ifEmpty { providerName }
    }

    fun matches(search: String): Boolean {
        val machine = if (cli.isEmpty()) "" else computer
        val haystack = listOf(name, key.model, providerName, note, account, machine, funding)
            .joinToString(" ").lowercase()
        return search.lowercase().split(' ').filter { it.isNotBlank() }.all { it in haystack }
    }

    /** What the assistant is told it may choose from. */
    val wire: Map<String, Any?>
        get() = buildMap {
            put("model", key.model)
            put("provider", key.provider)
            put("displayName", name)
            put("providerDisplayName", providerName)
            if (note.isNotEmpty()) put("description", note)
        }

    companion object {
        fun of(session: AdminSession, value: JSONObject): AdminAgentOption = AdminAgentOption(
            key = AdminAgentModelKey.of(value),
            name = value.text("displayName"),
            providerName = value.text("providerDisplayName"),
            note = when (value.text("localRuntime")) {
                "nessie_computer" -> session.adminText("settingsConnections.localInference.runtime.computer")
                "nessie_desktop" -> session.adminText("settingsConnections.localInference.runtime.desktop")
                else -> value.text("description")
            },
            account = value.text("accountLabel"),
            source = value.text("source").ifEmpty { "ledger" },
            cli = value.text("localCliEngine"),
            computer = value.text("localComputerLabel"),
            localBinding = value.text("localInferenceBindingId"),
            teamCodex = value.optBoolean("teamCodex"),
            ownCodex = value.optBoolean("ownCodex"),
            disabled = value.optBoolean("selectionDisabled"),
            availability = value.text("modelAvailability"),
            fundingTeam = value.text("fundingTeamName"),
            fundingOwner = value.text("fundingOwnerName"),
            context = if (value.agentHolds("contextWindowTokens")) value.agentWhole("contextWindowTokens") else null,
            contextSource = value.text("localContextSource"),
        )

        fun of(
            session: AdminSession, tier: AdminAgentTier, offer: JSONObject, restricted: Boolean,
        ): AdminAgentOption {
            val name = tier.title(session)
            return AdminAgentOption(
                key = AdminAgentModelKey.of(tier),
                name = name,
                note = tier.purpose(session),
                providerName = if (restricted) session.adminText("modelTiers.levelAccess.adminsOnly", "level" to name)
                else AdminAgentTiers.runsOn(offer),
                disabled = restricted,
                availability = if (restricted) "unavailable" else "",
            )
        }
    }
}

/** A coding program that answers with its owner's own plan. */
internal enum class AdminAgentCli(val wire: String, val label: String, val vendor: String, val command: String) {
    Claude("claude-code", "Claude Code", "Anthropic", "claude"),
    Codex("codex", "Codex", "OpenAI", "codex");

    fun words(computer: String): Array<Pair<String, Any?>> =
        arrayOf("engine" to label, "vendor" to vendor, "command" to command, "computer" to computer)

    companion object {
        fun of(wire: String): AdminAgentCli? = entries.firstOrNull { it.wire == wire }
    }
}

/** What the levels are set up to run on for this person, and what that means in words. */
internal class AdminAgentTiers(value: JSONObject = JSONObject()) {
    val offers: List<JSONObject> = value.rows("tiers")
    val residency = value.text("residency")
    private val credits = value.opt("referenceCredits") as? Number

    /** The offer a level runs on: its own, else the highest below it, else the lowest there is. */
    fun offer(wanted: AdminAgentTier, among: List<JSONObject> = offers): JSONObject? {
        val ranked = among.mapNotNull { offer -> tier(offer)?.let { it to offer } }.sortedBy { it.first }
        return (ranked.lastOrNull { it.first <= wanted } ?: ranked.firstOrNull())?.second
    }

    fun options(session: AdminSession, stored: AdminAgentTier?): List<AdminAgentOption> =
        AdminAgentTier.entries.mapNotNull { level ->
            val own = offers.firstOrNull { tier(it) == level }
            if (own != null) {
                AdminAgentOption.of(session, level, own, restricted = !open(own) && level != stored)
            } else if (level == stored) {
                offer(level)?.let { AdminAgentOption.of(session, level, it, restricted = false) }
            } else null
        }

    /** The level a new agent starts on. */
    val preset: AdminAgentTier? get() = offer(AdminAgentTier.usual, offers.filter { open(it) })?.let { tier(it) }

    val onlyForAdmins: Boolean get() = offers.isNotEmpty() && offers.none { open(it) }

    /** Why an agent keeps a level nobody else could choose for it now. */
    fun keptNotice(session: AdminSession, selected: AdminAgentTier?, stored: AdminAgentTier?): String? {
        if (selected == null || selected != stored) return null
        val level = selected.title(session)
        val own = offers.firstOrNull { tier(it) == selected }
        if (own != null) {
            return if (open(own)) null else session.adminText("modelTiers.levelAccess.keeps", "level" to level)
        }
        val other = offer(selected)?.let { tier(it) } ?: return null
        return session.adminText(
            "modelTiers.levelAccess.noLonger", "fallback" to other.title(session), "level" to level,
        )
    }

    fun residencyName(session: AdminSession): String = when (residency) {
        "eu" -> session.adminText("modelTiers.residency.eu.name")
        "us" -> session.adminText("modelTiers.residency.us.name")
        else -> session.adminText("modelTiers.residency.global.name")
    }

    fun runsOnLine(session: AdminSession, offer: JSONObject): String {
        val processed = when (residency) {
            "eu" -> session.adminText("modelTiers.residency.eu.processed")
            "us" -> session.adminText("modelTiers.residency.us.processed")
            else -> return session.adminText("modelTiers.runsOnModel", "model" to runsOn(offer))
        }
        return session.adminText("modelTiers.runsOnModelIn", "model" to runsOn(offer), "processed" to processed)
    }

    /** How far the reference credits go on this level, when anybody can say. */
    fun estimate(session: AdminSession, offer: JSONObject): String? {
        val estimate = offer.optJSONObject("estimate") ?: return null
        val words = session.agentWords
        val amount = "credits" to words.number(credits ?: return null)
        val replies = (estimate.opt("replies") as? Number)?.toInt()?.let {
            words.adminCount("agentSetup.capability.estimate.replyCount", it, "formatted" to words.number(it))
        }
        val tasks = (estimate.opt("tasks") as? Number)?.toInt()?.let {
            words.adminCount("agentSetup.capability.estimate.taskCount", it, "formatted" to words.number(it))
        }
        return when {
            replies != null && tasks != null -> session.adminText(
                "agentSetup.capability.estimate.both", amount, "replies" to replies, "tasks" to tasks,
            )
            replies != null ->
                session.adminText("agentSetup.capability.estimate.replies", amount, "replies" to replies)
            tasks != null -> session.adminText("agentSetup.capability.estimate.tasks", amount, "tasks" to tasks)
            else -> null
        }
    }

    companion object {
        fun runsOn(offer: JSONObject): String = offer.text("displayName") + " · " + offer.text("providerDisplayName")

        private fun tier(offer: JSONObject): AdminAgentTier? = AdminAgentTier.of(offer.text("tier"))
        private fun open(offer: JSONObject): Boolean = offer.opt("selectable") != false
    }
}

/** How long an agent thinks on a level. */
internal enum class AdminAgentThinking(val wire: String) {
    Quick("quick"), Standard("standard"), Deep("deep");

    fun title(session: AdminSession): String = when (this) {
        Quick -> session.adminText("agents.thinking.quick.name")
        Standard -> session.adminText("agents.thinking.standard.name")
        Deep -> session.adminText("agents.thinking.deep.name")
    }

    companion object {
        fun of(wire: String): AdminAgentThinking? = entries.firstOrNull { it.wire == wire }

        fun offered(offer: JSONObject): List<AdminAgentThinking> = buildList {
            if (offer.text("effort") !in setOf("none", "low")) add(Quick)
            add(Standard)
            if (offer.text("deepEffort").isNotEmpty()) add(Deep)
        }

        /** What a stored choice does on a level, including why it cannot have it. */
        fun hint(session: AdminSession, stored: AdminAgentThinking, offer: JSONObject): String {
            val level = "level" to (AdminAgentTier.of(offer.text("tier")) ?: AdminAgentTier.usual).title(session)
            val offered = offered(offer)
            val fell = stored !in offered
            val lines = buildList {
                if (fell) {
                    add(session.adminText("agents.thinking.fellBack", level, "choice" to stored.title(session)))
                }
                when (if (fell) Standard else stored) {
                    Quick -> add(session.adminText("agents.thinking.quick.hint"))
                    Standard -> add(session.adminText("agents.thinking.standard.hint", level))
                    Deep -> {
                        add(session.adminText("agents.thinking.deep.hint"))
                        if (offer.text("deepEffort") == "max") {
                            add(session.adminText("agents.thinking.deep.hintLong"))
                        }
                    }
                }
                if (Quick !in offered && stored != Quick) {
                    add(session.adminText("agents.thinking.quick.notOffered", level))
                }
                if (Deep !in offered && stored != Deep) {
                    add(session.adminText("agents.thinking.deep.notOffered", level))
                }
            }
            return lines.joinToString(" ")
        }
    }
}
