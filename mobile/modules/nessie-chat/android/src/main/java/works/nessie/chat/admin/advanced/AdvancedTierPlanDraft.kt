package works.nessie.chat

import org.json.JSONArray
import org.json.JSONObject

internal val advancedEfforts = listOf("none", "low", "medium", "high", "xhigh", "max")

/** One level of one place as it is being edited. */
internal data class AdvancedTierDraft(
    val provider: String = "", val model: String = "", val effort: String = "medium", val deep: String? = null,
) {
    val offered get() = model.isNotEmpty()
    val pair get() = provider + "\n" + model

    fun withStandard(next: String): AdvancedTierDraft {
        val choices = deepChoices(next)
        return copy(effort = next, deep = if (deep == null || deep in choices) deep else choices.firstOrNull())
    }

    companion object {
        fun deepChoices(above: String) = advancedEfforts.drop(advancedEfforts.indexOf(above) + 1)
    }
}

internal enum class AdvancedPlanProblem { Rate, Reference }

/** The whole plan as it is being edited. Numbers stay as typed until they are whole and in range. */
internal data class AdvancedPlanDraft(
    val ladders: Map<String, List<AdvancedTierDraft>>, val referenceCredits: String, val creditsPerUsd: String,
) {
    private val reference get() = whole(referenceCredits, 100..10_000_000)
    private val rate get() = whole(creditsPerUsd, 1..1_000_000)

    val problem: AdvancedPlanProblem? get() = when {
        reference == null -> AdvancedPlanProblem.Reference
        creditsPerUsd.isNotBlank() && rate == null -> AdvancedPlanProblem.Rate
        else -> null
    }

    fun level(place: String, tier: String): AdvancedTierDraft =
        ladders[place]?.getOrNull(advancedTiers.indexOf(tier)) ?: AdvancedTierDraft()

    fun with(level: AdvancedTierDraft, place: String, tier: String): AdvancedPlanDraft = copy(
        ladders = ladders + (place to advancedTiers.map { if (it == tier) level else level(place, it) }),
    )

    fun assigned(place: String): Boolean = ladders[place].orEmpty().any { it.offered }

    /** Every level a model runs, in words. */
    fun uses(choice: JSONObject, session: AdminSession): List<String> {
        val rules = AdvancedModelRules(session)
        val pair = AdvancedHosting.pair(choice)
        return advancedPlaces.flatMap { place ->
            advancedTiers.filter { level(place, it).offered && level(place, it).pair == pair }.map {
                session.adminText(
                    "aiModels.catalogue.use", "residency" to rules.placeName(place), "tier" to rules.tierName(it),
                )
            }
        }
    }

    fun body(): JSONObject {
        val places = JSONObject()
        for (place in advancedPlaces) {
            val ladder = JSONArray()
            for (tier in advancedTiers) {
                val level = level(place, tier)
                if (!level.offered) continue
                val entry = JSONObject().put("effort", level.effort).put("model", level.model)
                    .put("provider", level.provider).put("tier", tier)
                if (level.deep != null) entry.put("deepEffort", level.deep)
                ladder.put(entry)
            }
            places.put(place, ladder)
        }
        return JSONObject().put("creditsPerUsd", rate ?: JSONObject.NULL).put("ladders", places)
            .put("referenceCredits", reference ?: 1000)
    }

    companion object {
        private fun whole(typed: String, range: IntRange): Int? =
            typed.trim().takeIf { text -> text.length in 1..8 && text.all { it in '0'..'9' } }
                ?.toInt()?.takeIf { it in range }

        private fun level(saved: JSONObject?): AdvancedTierDraft =
            if (saved == null) AdvancedTierDraft() else AdvancedTierDraft(
                saved.text("provider"), saved.text("model"), saved.text("effort"),
                saved.text("deepEffort").ifEmpty { null },
            )

        fun of(plan: JSONObject): AdvancedPlanDraft = AdvancedPlanDraft(
            ladders = advancedPlaces.associateWith { place ->
                val saved = plan.obj("ladders").rows(place)
                advancedTiers.map { tier -> level(saved.firstOrNull { it.text("tier") == tier }) }
            },
            referenceCredits = plan.advancedNumber("referenceCredits")?.toInt()?.toString().orEmpty(),
            creditsPerUsd = plan.advancedNumber("creditsPerUsd")?.toInt()?.toString().orEmpty(),
        )
    }
}

/** Which model services promise to stay in a region. Anywhere admits every service. */
internal object AdvancedHosting {
    private val locked = mapOf("openai-us" to "us", "openai-eu" to "eu", "anthropic-us" to "us", "bedrock-eu" to "eu")

    fun allowed(provider: String, place: String): Boolean =
        place == "global" || locked[provider.trim().lowercase()] == place

    fun region(session: AdminSession, choice: JSONObject): String = when (choice.text("hostingRegion")) {
        "eu" -> session.adminText("aiModels.regions.eu")
        "us" -> session.adminText("aiModels.regions.us")
        "cn" -> session.adminText("aiModels.regions.cn")
        else -> session.adminText("aiModels.catalogue.regionUnknown")
    }

    fun name(choice: JSONObject): String = choice.text("displayName") + " · " + choice.text("providerDisplayName")
    fun pair(choice: JSONObject): String = choice.text("provider") + "\n" + choice.text("model")
}
