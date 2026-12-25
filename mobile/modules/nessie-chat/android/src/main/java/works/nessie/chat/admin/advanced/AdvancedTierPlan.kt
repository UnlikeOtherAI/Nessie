package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

/** Super users › Models and levels: the model behind every level of every place, and every model there is. */
@Composable
internal fun AdvancedTierPlanScreen(session: AdminSession) {
    val rules = remember(session) { AdvancedModelRules(session) }
    val asked = session.query["tab"].orEmpty()
    var tab by remember { mutableStateOf(if (asked in advancedPlaces + "models") asked else "global") }
    var version by remember { mutableIntStateOf(0) }
    AdminScreen(session.page, session.adminText("aiModels.plan.title"), onRefresh = { version++ }) {
        NessieTabStrip(
            tab, { tab = it },
            advancedPlaces.map { NessieTab(it, rules.placeName(it)) } +
                NessieTab("models", session.adminText("aiModels.catalogue.title")),
        )
        AdvancedRead(
            session, "tier-plan", session.adminText("aiModels.plan.loadFailed"), version = version,
            load = { session.get("/api/v1/inference/tier-plan") },
        ) { loaded ->
            val plan = remember(session) { AdvancedPlanEditing(session, loaded) }
            LaunchedEffect(loaded) { plan.settled(loaded) }
            val autosave = rememberAdvancedAutosave(plan)
            if (tab == "models") AdvancedTierCatalogue(session, plan.settings, plan.draft)
            else PlanPlace(plan, autosave, tab)
        }
    }
}

/** The saved plan and what is being changed in it. */
private class AdvancedPlanEditing(val session: AdminSession, loaded: JSONObject) {
    val rules = AdvancedModelRules(session)
    var settings by mutableStateOf(loaded)
        private set
    private var edited by mutableStateOf<AdvancedPlanDraft?>(null)
    val draft get() = edited ?: AdvancedPlanDraft.of(settings.obj("value"))
    val choices: List<JSONObject>? get() = if (settings.isNull("choices")) null else settings.rows("choices")

    fun settled(next: JSONObject) {
        settings = next
        if (edited == AdvancedPlanDraft.of(next.obj("value"))) edited = null
    }

    fun change(next: AdvancedPlanDraft, autosave: AdvancedAutosave, now: Boolean) {
        edited = next
        if (next.problem != null) return autosave.forget()
        autosave.save(now, refused = { refusal ->
            edited = null
            autosave.refusal = advancedFailure(session, refusal, session.adminText("aiModels.plan.saveFailed"))
        }) {
            settings = session.put("/api/v1/inference/tier-plan", JSONObject().put("value", next.body()))
            if (edited == next) edited = null
        }
    }

    fun choice(level: AdvancedTierDraft): JSONObject? =
        choices?.firstOrNull { AdvancedHosting.pair(it) == level.pair }

    fun assigned(place: String, tier: String): String {
        val level = draft.level(place, tier)
        if (!level.offered) return session.adminText("aiModels.plan.notOffered")
        return choice(level)?.text("displayName") ?: level.model
    }

    fun about(place: String, tier: String): String {
        val level = draft.level(place, tier)
        val choice = choice(level)?.let {
            listOf(it.text("model"), it.text("providerDisplayName"), AdvancedHosting.region(session, it))
                .joinToString(" · ")
        }
        val long = if (level.offered && level.deep == "max") {
            session.adminText("aiModels.plan.deepLongNote", "name" to rules.tierName(tier))
        } else null
        return listOfNotNull(rules.tierAbout(tier), choice, preview(place, tier, level), long).joinToString("\n")
    }

    /** What people read about the level today, or that they read it once this is saved. */
    private fun preview(place: String, tier: String, level: AdvancedTierDraft): String? {
        if (!level.offered) return null
        val value = settings.obj("value")
        val saved = AdvancedPlanDraft.of(value).level(place, tier)
        if (saved.pair != level.pair || saved.effort != level.effort) {
            return session.adminText("aiModels.plan.previewAfterSave")
        }
        val offer = settings.obj("preview").rows(place).firstOrNull { it.text("tier") == tier }
        if (offer == null || value.isNull("creditsPerUsd")) return null
        return rules.estimate(offer, value.advancedNumber("referenceCredits"))?.let {
            session.adminText("aiModels.plan.previewNow", "estimate" to it)
        } ?: session.adminText("aiModels.plan.previewNoPrice")
    }
}

@Composable
private fun PlanPlace(plan: AdvancedPlanEditing, autosave: AdvancedAutosave, place: String) {
    val session = plan.session
    var level by remember { mutableStateOf<String?>(null) }
    val draft = plan.draft
    AdvancedText(
        when (place) {
            "us" -> session.adminText("aiModels.plan.place.us", "percent" to "10")
            "eu" -> session.adminText("aiModels.plan.place.eu", "percent" to "10")
            else -> session.adminText("aiModels.plan.place.global")
        },
        color = NessieColorRole.Ink,
    )
    AdvancedText(session.adminText("aiModels.plan.intro"))
    AdvancedSaveLine(autosave)
    if (!plan.settings.optBoolean("saved")) AdvancedNotice(session.adminText("aiModels.plan.builtIn"))
    if (plan.choices == null) AdvancedNotice(
        session.adminText("aiModels.plan.catalogueUnavailable") + " " +
            session.adminText("aiModels.plan.catalogueStillWorks"),
        tone = NessieTone.Warning,
    )
    if (!draft.assigned(place)) EmptyPlace(plan, place)
    NessieSection(footer = session.adminText("aiModels.plan.thinkingNote")) {
        advancedTiers.forEach { tier ->
            key(tier) {
                NessieListRow(
                    plan.rules.tierName(tier), subtitle = plan.about(place, tier), meta = plan.assigned(place, tier),
                    accessory = NessieRowAccessory.Chevron, subtitleLines = 12, onClick = { level = tier },
                )
            }
        }
    }
    PlanNumbers(plan, autosave)
    val open = level
    NessieSheet(
        open?.let(plan.rules::tierName).orEmpty(), open != null, { level = null }, size = NessieSheetSize.Large,
    ) {
        if (open != null) {
            TierLevel(plan, place, open) { plan.change(plan.draft.with(it, place, open), autosave, now = true) }
            draft.problem?.let { AdvancedNotice(problemWords(session, it), tone = NessieTone.Warning) }
            AdvancedSaveLine(autosave)
        }
    }
}

@Composable
private fun EmptyPlace(plan: AdvancedPlanEditing, place: String) {
    val session = plan.session
    val fallback = plan.settings.obj("deploymentDefault")
    if (fallback.text("model").isNotEmpty() && AdvancedHosting.allowed(fallback.text("provider"), place)) {
        AdvancedNotice(session.adminText("aiModels.plan.emptyRunsOnDefault", "model" to fallback.text("model")))
    } else {
        AdvancedNotice(
            session.adminText("aiModels.plan.emptyUnavailable", "residency" to plan.rules.placeName(place)),
            tone = NessieTone.Warning,
        )
    }
}

private fun problemWords(session: AdminSession, problem: AdvancedPlanProblem): String =
    if (problem == AdvancedPlanProblem.Rate) session.adminText("aiModels.plan.estimates.rateInvalid")
    else session.adminText("aiModels.plan.estimates.referenceInvalid")

@Composable
private fun PlanNumbers(plan: AdvancedPlanEditing, autosave: AdvancedAutosave) {
    val session = plan.session
    val draft = plan.draft
    NessieSectionHeader(session.adminText("aiModels.plan.estimates.title"))
    AdvancedText(session.adminText("aiModels.plan.estimates.intro"))
    AdvancedInput(
        session.adminText("aiModels.plan.estimates.reference"), draft.referenceCredits,
        { plan.change(plan.draft.copy(referenceCredits = it), autosave, now = false) },
        help = session.adminText("aiModels.plan.estimates.referenceHelp"),
        error = draft.problem?.takeIf { it == AdvancedPlanProblem.Reference }?.let { problemWords(session, it) },
        code = true,
    )
    AdvancedInput(
        session.adminText("aiModels.plan.estimates.rate"), draft.creditsPerUsd,
        { plan.change(plan.draft.copy(creditsPerUsd = it), autosave, now = false) },
        placeholder = session.adminText("aiModels.plan.estimates.ratePlaceholder"),
        help = session.adminText("aiModels.plan.estimates.rateHelp"),
        error = draft.problem?.takeIf { it == AdvancedPlanProblem.Rate }?.let { problemWords(session, it) },
        code = true,
    )
}

/** The model of one level and how much it thinks. */
@Composable
private fun TierLevel(
    plan: AdvancedPlanEditing, place: String, tier: String, change: (AdvancedTierDraft) -> Unit,
) {
    val session = plan.session
    val level = plan.draft.level(place, tier)
    val name = plan.rules.tierName(tier)
    val choices = plan.choices?.filter { AdvancedHosting.allowed(it.text("provider"), place) }
    AdvancedText(plan.about(place, tier))
    if (choices != null) {
        if (level.offered && choices.none { AdvancedHosting.pair(it) == level.pair }) AdvancedNotice(
            session.adminText("aiModels.plan.modelUnavailable", "model" to level.model, "name" to name),
            tone = NessieTone.Warning,
        )
        TierModels(session, choices, level, change)
    }
    if (!level.offered) return
    AdvancedChoice(
        session.adminText("aiModels.plan.standardFor", "name" to name), level.effort,
        { if (it != level.effort) change(level.withStandard(it)) },
        advancedEfforts.map { NessieOption(it, effortName(it)) },
    )
    AdvancedChoice(
        session.adminText("aiModels.plan.deepFor", "name" to name), level.deep.orEmpty(),
        { if (it != level.deep.orEmpty()) change(level.copy(deep = it.ifEmpty { null })) },
        listOf(NessieOption("", session.adminText("aiModels.plan.deepNotOffered"))) +
            AdvancedTierDraft.deepChoices(level.effort).map { NessieOption(it, effortName(it)) },
    )
    AdvancedButton(session.adminText("aiModels.plan.removeTier", "name" to name), destructive = true) {
        change(level.copy(provider = "", model = ""))
    }
}

private fun effortName(effort: String) = if (effort == "none") "off" else effort

@Composable
private fun TierModels(
    session: AdminSession, choices: List<JSONObject>, level: AdvancedTierDraft, change: (AdvancedTierDraft) -> Unit,
) {
    var filter by remember { mutableStateOf("") }
    val query = filter.trim().lowercase()
    val found = choices.filter { choice ->
        query.isEmpty() || listOf("model", "displayName", "providerDisplayName").any {
            query in choice.text(it).lowercase()
        }
    }
    NessiePageMargin {
        NessieSearchField(filter, { filter = it }, placeholder = session.adminText("aiModels.models.find"))
    }
    if (found.isEmpty()) return NessieEmptyState(session.adminText("aiModels.plan.noModelMatches"))
    NessieSection(title = session.adminText("aiModels.plan.chooseModel")) {
        found.forEach { choice ->
            val pair = AdvancedHosting.pair(choice)
            key(pair) {
                NessieChoiceRow(
                    choice.text("displayName"), pair == level.pair,
                    {
                        if (pair != level.pair) {
                            change(level.copy(provider = choice.text("provider"), model = choice.text("model")))
                        }
                    },
                    detail = choice.text("providerDisplayName") + " · " + AdvancedHosting.region(session, choice),
                )
            }
        }
    }
}
