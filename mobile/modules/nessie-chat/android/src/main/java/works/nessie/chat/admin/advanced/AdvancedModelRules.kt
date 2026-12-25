package works.nessie.chat

import org.json.JSONObject

internal val advancedPlaces = listOf("global", "us", "eu")
internal val advancedTiers = listOf("low", "medium", "high", "xhigh", "max", "ultra")
internal val advancedAccess = listOf("everyone", "admins", "no_one")

/** Where models run, who may choose a level, and what a change moves: the words of Admin › AI models. */
internal class AdvancedModelRules(private val session: AdminSession) {
    private val copy = AdvancedCopy(session)

    fun placeName(place: String) = session.adminText("modelTiers.residency." + place + ".name")
    fun placeAbout(place: String) = session.adminText("modelTiers.residency." + place + ".description")
    fun tierName(tier: String) = session.adminText("modelTiers.tiers." + tier + ".name")
    fun tierAbout(tier: String) = session.adminText("modelTiers.tiers." + tier + ".description")

    fun accessName(value: String): String = when (value) {
        "admins" -> session.adminText("aiModels.levels.access.admins")
        "no_one" -> session.adminText("aiModels.levels.access.none")
        "follow" -> session.adminText("aiModels.levels.access.follow")
        else -> session.adminText("aiModels.levels.access.everyone")
    }

    fun estimate(offer: JSONObject, credits: Double?): String? {
        if (credits == null) return null
        val replies = offer.obj("estimate").advancedNumber("replies")
        val tasks = offer.obj("estimate").advancedNumber("tasks")
        if (replies == null && tasks == null) return null
        val replyWords = replies?.let {
            copy.adminCount("agentSetup.capability.estimate.replyCount", it.toInt(), "formatted" to copy.number(it))
        }.orEmpty()
        val taskWords = tasks?.let {
            copy.adminCount("agentSetup.capability.estimate.taskCount", it.toInt(), "formatted" to copy.number(it))
        }.orEmpty()
        val values = arrayOf<Pair<String, Any?>>(
            "credits" to copy.number(credits), "replies" to replyWords, "tasks" to taskWords,
        )
        return when {
            replies == null -> session.adminText("agentSetup.capability.estimate.tasks", *values)
            tasks == null -> session.adminText("agentSetup.capability.estimate.replies", *values)
            else -> session.adminText("agentSetup.capability.estimate.both", *values)
        }
    }

    fun priceTag(percent: Int, available: Boolean): String = when {
        !available -> session.adminText("modelTiers.residency.price.unavailable")
        percent > 0 -> session.adminText("modelTiers.residency.price.surcharge", "percent" to percent)
        else -> session.adminText("modelTiers.residency.price.standard")
    }

    fun inForce(place: String, percent: Int, team: String): String =
        if (place == "global") session.adminText("aiModels.residency.inForceAnywhere", "team" to team)
        else session.adminText(
            "aiModels.residency.inForceRegion", "description" to placeAbout(place), "percent" to percent,
            "residency" to placeName(place), "team" to team,
        )

    fun decidedBy(source: String, team: String): String = when (source) {
        "organisation_required" -> session.adminText("aiModels.residency.decidedBy.required")
        "organisation_default" -> session.adminText("aiModels.residency.decidedBy.default", "team" to team)
        else -> session.adminText("aiModels.residency.decidedBy.team", "team" to team)
    }
}

private fun rank(value: String) = advancedAccess.indexOf(value).coerceAtLeast(0)

/** The level itself, else the nearest one below it, else the lowest offered. */
private fun answering(ladder: List<JSONObject>, tier: String): JSONObject? {
    val sorted = ladder.sortedBy { advancedTiers.indexOf(it.text("tier")) }
    return sorted.lastOrNull { advancedTiers.indexOf(it.text("tier")) <= advancedTiers.indexOf(tier) }
        ?: sorted.firstOrNull()
}

/** A null [access] sends the team back to following the organisation. */
internal data class AdvancedAccessChange(val level: String, val access: String?, val tier: String)

/** A question before a change that moves somebody: what it does, and the button that repeats it. */
internal data class AdvancedConfirmCopy(val title: String, val lines: List<String>, val action: String)

/** The residency settings of `GET /api/v1/inference/residency`, read through their rules. */
internal class AdvancedResidency(private val session: AdminSession, val raw: JSONObject) {
    private val rules = AdvancedModelRules(session)
    private val copy = AdvancedCopy(session)

    val organisation: JSONObject = raw.obj("organisation")
    val team: JSONObject? = raw.optJSONObject("team")
    val editsOrganisation = raw.obj("canEdit").optBoolean("organisation")
    val editsTeam = raw.obj("canEdit").optBoolean("team")
    val required = organisation.optBoolean("required")
    val organisationPlace = organisation.text("value")
    val placeInForce = team?.text("effective") ?: organisationPlace
    val teamChoice = team?.text("value").orEmpty().ifEmpty { "follow" }

    fun ladder(place: String): List<JSONObject> = raw.obj("ladders").rows(place)
    fun available(place: String) = ladder(place).isNotEmpty()
    fun surcharge(place: String): Int =
        raw.obj("surchargePercent").advancedNumber(place)?.toInt() ?: if (place == "global") 0 else 10
    val regionPercent: Int get() = advancedPlaces.maxOf(::surcharge)

    fun about(place: String): String {
        val names = ladder(place).map { it.text("displayName") }.distinct()
        val models = if (names.isEmpty()) session.adminText("aiModels.residency.unavailable")
            else session.adminText("aiModels.residency.models", "models" to names.joinToString(", "))
        return rules.placeAbout(place) + " " + models
    }

    fun organisationAccess(tier: String): String =
        organisation.obj("levelAccess").text(tier).ifEmpty { "everyone" }

    fun teamAccessChoice(tier: String): String {
        val own = team?.obj("levelAccess")?.text(tier).orEmpty()
        return if (own.isNotEmpty() && rank(own) > rank(organisationAccess(tier))) own else "follow"
    }

    fun teamAccessChoices(tier: String): List<String> =
        listOf("follow") + advancedAccess.filter { rank(it) > rank(organisationAccess(tier)) }

    /** Everyone's access to every level once a change is made. */
    private fun accessAfter(change: AdvancedAccessChange, organisationOnly: Boolean): Map<String, String> =
        advancedTiers.associateWith { tier ->
            val mine = change.tier == tier
            val base = change.access?.takeIf { mine && change.level == "organisation" } ?: organisationAccess(tier)
            val own = if (change.level == "team" && mine) change.access.orEmpty()
                else team?.obj("levelAccess")?.text(tier).orEmpty()
            if (!organisationOnly && !required && own.isNotEmpty() && rank(own) > rank(base)) own else base
        }

    fun leavesNoLevel(change: AdvancedAccessChange): Boolean =
        accessAfter(change, change.level == "organisation").values.all { it == "no_one" }

    private fun agentsMoved(change: AdvancedAccessChange): Int =
        if (change.level == "organisation") raw.obj("impact").obj("agentsOnLevel").advancedCount(change.tier)
        else raw.obj("teamAgentsOnLevel").advancedCount(change.tier)

    /** The question before a level closes under agents that run on it. */
    fun confirm(change: AdvancedAccessChange, teamName: String): AdvancedConfirmCopy? {
        val organisationNow = organisationAccess(change.tier)
        val before = if (change.level == "organisation") organisationNow
            else team?.obj("effectiveLevelAccess")?.text(change.tier).orEmpty().ifEmpty { "everyone" }
        val after = if (change.level == "team" && change.access != null)
            listOf(change.access, organisationNow).maxBy(::rank) else change.access
        val moved = agentsMoved(change)
        if (after != "no_one" || before == "no_one" || moved < 1) return null
        val level = rules.tierName(change.tier)
        val open = accessAfter(change, change.level == "organisation" && team == null)
        val rest = ladder(placeInForce).filter { it.text("tier") != change.tier && open[it.text("tier")] != "no_one" }
        val fallback = answering(rest, change.tier)?.let { rules.tierName(it.text("tier")) }.orEmpty()
        return AdvancedConfirmCopy(
            title = if (change.level == "team")
                session.adminText("aiModels.levels.access.stop.titleTeam", "level" to level, "team" to teamName)
            else session.adminText("aiModels.levels.access.stop.title", "level" to level),
            lines = listOf(
                copy.adminCount(
                    "aiModels.levels.access.stop.agents", moved, "fallback" to fallback, "level" to level,
                ),
                session.adminText("aiModels.levels.access.stop.keeps", "level" to level),
                session.adminText("aiModels.levels.access.stop.picker", "level" to level),
            ),
            action = session.adminText("aiModels.levels.access.stop.action", "level" to level),
        )
    }

    private fun levelLines(from: String, to: String): List<String> {
        val name = rules.placeName(to)
        return advancedTiers.mapNotNull { tier ->
            val before = ladder(from).firstOrNull { it.text("tier") == tier } ?: return@mapNotNull null
            val level = rules.tierName(tier)
            val after = ladder(to).firstOrNull { it.text("tier") == tier }
                ?: return@mapNotNull answering(ladder(to), tier)?.let {
                    session.adminText(
                        "aiModels.residency.confirm.levelGone", "fallback" to rules.tierName(it.text("tier")),
                        "level" to level, "residency" to name,
                    )
                }
            if (after.text("displayName") == before.text("displayName")) null
            else session.adminText(
                "aiModels.residency.confirm.levelModel", "level" to level, "model" to after.text("displayName"),
                "previous" to before.text("displayName"), "residency" to name,
            )
        }
    }

    private fun closing() = listOf(
        session.adminText("aiModels.residency.confirm.when"),
        session.adminText("aiModels.residency.confirm.ownModels"),
    )

    fun confirmOrganisation(place: String): AdvancedConfirmCopy {
        val from = organisationPlace
        val name = "residency" to rules.placeName(place)
        val percent = "percent" to regionPercent
        val where = when {
            place == "us" -> session.adminText("aiModels.residency.confirm.where.us")
            place == "eu" -> session.adminText("aiModels.residency.confirm.where.eu")
            from == "us" -> session.adminText("aiModels.residency.confirm.where.global.fromUs")
            from == "eu" -> session.adminText("aiModels.residency.confirm.where.global.fromEu")
            else -> null
        }
        val teams = if (required) session.adminText("aiModels.residency.confirm.teams.required", name)
            else session.adminText("aiModels.residency.confirm.teams.default")
        val cost = when {
            from == place -> null
            from == "global" -> session.adminText("aiModels.residency.confirm.cost.added", percent)
            place == "global" -> session.adminText("aiModels.residency.confirm.cost.removed", percent)
            else -> session.adminText("aiModels.residency.confirm.cost.same", percent)
        }
        return AdvancedConfirmCopy(
            title = session.adminText("aiModels.residency.confirm.title", name),
            lines = listOfNotNull(where, teams, cost) + levelLines(from, place) + closing(),
            action = session.adminText("aiModels.residency.confirm.action", name),
        )
    }

    fun confirmTeam(choice: String, teamName: String): AdvancedConfirmCopy {
        val from = placeInForce
        val follow = choice == "follow"
        val place = if (follow) organisationPlace else choice
        val name = "residency" to rules.placeName(place)
        val named = "team" to teamName
        val percent = "percent" to regionPercent
        val cost = when {
            from == place -> null
            from == "global" -> session.adminText("aiModels.residency.confirm.team.cost.added", percent, named)
            place == "global" -> session.adminText("aiModels.residency.confirm.team.cost.removed", percent, named)
            else -> session.adminText("aiModels.residency.confirm.cost.same", percent)
        }
        return AdvancedConfirmCopy(
            title = if (follow) session.adminText("aiModels.residency.confirm.team.titleFollow", named)
                else session.adminText("aiModels.residency.confirm.team.title", name, named),
            lines = listOfNotNull(
                session.adminText("aiModels.residency.confirm.team.where." + place, named),
                if (follow) session.adminText("aiModels.residency.confirm.team.follows", named) else null,
                cost,
            ) + (if (from == place) emptyList() else levelLines(from, place)) + listOf(
                session.adminText("aiModels.residency.confirm.when"),
                session.adminText("aiModels.residency.confirm.team.only", named),
                session.adminText("aiModels.residency.confirm.ownModels"),
            ),
            action = if (follow) session.adminText("aiModels.residency.confirm.team.actionFollow")
                else session.adminText("aiModels.residency.confirm.team.action", name),
        )
    }

    /** Requiring or releasing asks first only when it moves somebody. */
    fun confirmRequired(next: Boolean): AdvancedConfirmCopy? {
        val impact = raw.optJSONObject("impact") ?: return null
        val elsewhere = impact.advancedCount("teamsElsewhere")
        val stricter = impact.advancedCount("teamsStricterLevels")
        val own = impact.advancedCount("teamsWithOwnPlace")
        if (stricter + (if (next) elsewhere else own) == 0) return null
        if (next) {
            val percent = "percent" to regionPercent
            val cost = when {
                elsewhere == 0 -> null
                organisationPlace == "global" ->
                    session.adminText("aiModels.residency.confirm.require.cost.removed", percent)
                else -> session.adminText("aiModels.residency.confirm.require.cost.added", percent)
            }
            return AdvancedConfirmCopy(
                title = session.adminText("aiModels.residency.confirm.require.title"),
                lines = listOfNotNull(
                    if (elsewhere > 0) copy.adminCount(
                        "aiModels.residency.confirm.require.teams", elsewhere,
                        "residency" to rules.placeName(organisationPlace),
                    ) else null,
                    if (stricter > 0) copy.adminCount("aiModels.residency.confirm.require.levels", stricter) else null,
                    session.adminText("aiModels.residency.confirm.require.noChoice"),
                    cost,
                ) + closing(),
                action = session.adminText("aiModels.residency.confirm.require.action"),
            )
        }
        return AdvancedConfirmCopy(
            title = session.adminText("aiModels.residency.confirm.release.title"),
            lines = listOfNotNull(
                if (own > 0) copy.adminCount("aiModels.residency.confirm.release.teams", own) else null,
                if (stricter > 0) session.adminText("aiModels.residency.confirm.release.levels") else null,
                session.adminText("aiModels.residency.confirm.release.rest"),
            ) + closing(),
            action = session.adminText("aiModels.residency.confirm.release.action"),
        )
    }
}
