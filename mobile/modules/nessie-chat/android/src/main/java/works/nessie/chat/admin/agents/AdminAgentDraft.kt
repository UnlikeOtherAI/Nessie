package works.nessie.chat

import org.json.JSONObject

/** What a person may set on an agent before it is sent anywhere. */
internal data class AdminAgentDraft(
    val name: String = "",
    val role: String = "",
    val instructions: String = "",
    val style: String = "",
    val model: AdminAgentModelKey = AdminAgentModelKey(),
    /** The own plan its owner said everyone who talks to this agent may use. Being offered it is no yes. */
    val lent: AdminAgentModelKey? = null,
    val effort: String = AdminAgentEffort.Medium.wire,
    val context: String = "standard",
    val thinking: AdminAgentThinking = AdminAgentThinking.Standard,
    val voice: String = "",
    val todos: Boolean = false,
    val shared: Boolean = true,
    val tools: Map<String, Boolean> = emptyMap(),
) {
    val started: Boolean get() = name.isNotBlank() || instructions.isNotBlank()

    companion object {
        /** What an agent has now. Its instructions live in its documents, once those can be read. */
        fun of(agent: AdminAgentRecord, documents: JSONObject, model: AdminAgentModelKey): AdminAgentDraft {
            val value = agent.value
            fun document(role: String): String? =
                documents.rows("coreDocuments").firstOrNull { it.text("role") == role }?.text("markdown")
            return AdminAgentDraft(
                name = agent.name,
                role = agent.role,
                instructions = document("identity") ?: value.text("systemPrompt"),
                style = document("working_rules") ?: value.text("speakingStyle"),
                model = model,
                effort = value.text("effort").ifEmpty { AdminAgentEffort.Medium.wire },
                context = value.text("contextStrategy").takeUnless { agent.builtIn || it.isEmpty() } ?: "standard",
                thinking = AdminAgentThinking.of(value.text("thinking")) ?: AdminAgentThinking.Standard,
                voice = value.text("voiceName"),
                todos = agent.todosEnabled,
                shared = !agent.isPrivate,
                tools = AdminAgentToolPolicy.of(value.obj("toolPolicy")),
            )
        }
    }
}

/** Read what the person typed even while the field previews an assistant suggestion. */
internal fun AdminAgentDraft.withoutProposals(
    proposed: Set<AdminAgentSetting>, before: AdminAgentDraft,
): AdminAgentDraft = proposed.fold(this) { value, setting -> setting.copied(before, value) }

/** One thing that saves by itself on an agent's page. */
internal enum class AdminAgentSetting {
    Name, Role, Instructions, Style, Model, Effort, Context, Voice, Thinking;

    /** Words somebody typed, which a refused save leaves on the page to be copied. */
    val isLongText: Boolean get() = this == Instructions || this == Style

    /** The setting as the assistant's proposal names it. */
    fun label(session: AdminSession): String = when (this) {
        Name -> session.adminText("agentPage.proposal.fields.name")
        Role -> session.adminText("agentPage.proposal.fields.role")
        Instructions -> session.adminText("agentPage.proposal.fields.systemPrompt")
        Style -> session.adminText("agentPage.proposal.fields.speakingStyle")
        Model -> session.adminText("agentPage.proposal.fields.model")
        Effort, Thinking -> session.adminText("agentPage.proposal.fields.effort")
        Context -> session.adminText("agentPage.proposal.fields.contextStrategy")
        Voice -> session.adminText("agentPage.proposal.fields.voiceName")
    }

    /** `target` with this setting as `source` has it. */
    fun copied(source: AdminAgentDraft, target: AdminAgentDraft): AdminAgentDraft = when (this) {
        Name -> target.copy(name = source.name)
        Role -> target.copy(role = source.role)
        Instructions -> target.copy(instructions = source.instructions)
        Style -> target.copy(style = source.style)
        Model -> target.copy(model = source.model, lent = source.lent)
        Effort -> target.copy(effort = source.effort)
        Context -> target.copy(context = source.context)
        Voice -> target.copy(voice = source.voice)
        Thinking -> target.copy(thinking = source.thinking)
    }

    fun differs(one: AdminAgentDraft, other: AdminAgentDraft): Boolean = copied(one, other) != other

    /** The setting in the body of an update. A model has words of its own. */
    fun write(draft: AdminAgentDraft, body: MutableMap<String, Any?>) {
        when (this) {
            Name -> body["name"] = draft.name
            Role -> body["role"] = draft.role
            Instructions -> body["systemPrompt"] = draft.instructions
            Style -> body["speakingStyle"] = draft.style.ifEmpty { null }
            Model -> Unit
            Effort -> body["effort"] = draft.effort
            Context -> body["contextStrategy"] = draft.context
            Voice -> body["voiceName"] = draft.voice.ifEmpty { null }
            Thinking -> body["thinking"] = draft.thinking.stored
        }
    }
}

/** The usual amount is stored as nothing at all. */
internal val AdminAgentThinking.stored: String? get() = wire.takeUnless { this == AdminAgentThinking.Standard }

/** How hard a person's own model thinks. */
internal enum class AdminAgentEffort(val wire: String) {
    Off("none"), Low("low"), Medium("medium"), High("high"), XHigh("xhigh"), Max("max");

    fun title(session: AdminSession): String = when (this) {
        Off -> session.adminText("agentPage.config.efforts.none")
        Low -> session.adminText("agentPage.config.efforts.low")
        Medium -> session.adminText("agentPage.config.efforts.medium")
        High -> session.adminText("agentPage.config.efforts.high")
        XHigh -> session.adminText("agentPage.config.efforts.ultra")
        Max -> session.adminText("agentPage.config.efforts.max")
    }

    fun hint(session: AdminSession): String = when (this) {
        Off -> session.adminText("agentPage.config.effortHints.none")
        Low -> session.adminText("agentPage.config.effortHints.low")
        Medium -> session.adminText("agentPage.config.effortHints.medium")
        High -> session.adminText("agentPage.config.effortHints.high")
        XHigh -> session.adminText("agentPage.config.effortHints.ultra")
        Max -> session.adminText("agentPage.config.effortHints.max")
    }
}

/** Ready-made ways of speaking. The text is what the agent is told, so it is the same in every language. */
internal enum class AdminAgentStyle(val text: String) {
    Warm(
        "Talk like a friendly colleague: plain language, contractions, the odd aside. " +
            "Warm without being gushing, and never formal for the sake of it.",
    ),
    Direct(
        "Answer first, in as few words as the question deserves. " +
            "No preamble, no restating the question, no closing offers of further help.",
    ),
    Formal(
        "Write in full, measured sentences and precise wording. No slang, no contractions, no jokes. " +
            "Say plainly when something is uncertain.",
    ),
    Playful(
        "Keep it light — a bit of wit and personality is welcome. " +
            "Never let a joke get in the way of the answer, and drop it entirely when the subject is serious.",
    ),
    Patient(
        "Assume the person is new to this. Explain the reasoning as well as the answer, " +
            "define terms the first time they appear, and offer the next step.",
    );

    fun title(session: AdminSession): String = when (this) {
        Warm -> session.adminText("agents.designer.speech.presets.warm")
        Direct -> session.adminText("agents.designer.speech.presets.direct")
        Formal -> session.adminText("agents.designer.speech.presets.formal")
        Playful -> session.adminText("agents.designer.speech.presets.playful")
        Patient -> session.adminText("agents.designer.speech.presets.patient")
    }

    companion object {
        const val LIMIT = 600

        fun matching(text: String): AdminAgentStyle? = entries.firstOrNull { it.text == text.trim() }
    }
}

/** The voices a call can be spoken in, with what each provider says about them. */
internal object AdminAgentVoices {
    val fish = listOf(
        "Clara", "Nora", "Owen", "Marco", "Milo", "Jonah", "Harper", "Patricia", "Maddie", "Ethan", "Tyler",
        "Brianna",
    )
    val described = listOf(
        "marin" to "Natural and conversational. The default.", "cedar" to "Calm, grounded, and steady.",
        "pearl" to "Warm and natural.", "quartz" to "Clear and natural.", "ripple" to "Light and brisk.",
        "halo" to "Measured and polite.", "vesper" to "Calm and assured.", "willow" to "Warm and fluent.",
        "stone" to "Steady and concise.", "gleam" to "Bright and friendly.",
        "meridian" to "Balanced and articulate.", "sage" to "Clear, measured, and thoughtful.",
        "coral" to "Warm, expressive, and approachable.", "ash" to "Direct, crisp, and focused.",
        "verse" to "Bright, lively, and articulate.", "ballad" to "Soft, gentle, and unhurried.",
        "alloy" to "Neutral and even across topics.", "echo" to "Deep, calm, and resonant.",
        "shimmer" to "Light, clear, and upbeat.", "Charon" to "Low and even. The default.",
        "Puck" to "Brighter and quicker.", "Kore" to "Warm, unhurried.", "Fenrir" to "Deep, deliberate.",
        "Aoede" to "Light and airy.", "Leda" to "Soft, close.", "Orus" to "Firm and clear.",
        "Zephyr" to "Crisp and energetic.",
    )
}
