package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.CancellationException
import org.json.JSONObject
import works.nessie.ui.*

private const val OWN_COMPUTERS = "inference.localAgents.enabled"

/** Admin › AI models: where models run and who may choose a level, or this device's own dictation. */
@Composable
internal fun AdvancedModelsScreen(session: AdminSession) {
    var tab by remember { mutableStateOf(if (session.query["tab"] == "audio") "audio" else "models") }
    var refresh by remember { mutableIntStateOf(0) }
    AdminScreen(session.page, session.adminText("operations.adminPages.models"), onRefresh = { refresh++ }) {
        NessieTabStrip(
            tab, { tab = it },
            listOf(
                NessieTab("models", session.adminText("aiModels.tabs.models")),
                NessieTab("audio", session.adminText("aiModels.tabs.audio")),
            ),
        )
        if (tab == "audio") AdvancedDeviceAudio(session)
        else {
            AdvancedModelPolicy(session, refresh)
            AdvancedLocalModels(session, refresh)
        }
    }
}

/** What the page knows of the place, the levels and AI on people's own computers. */
private class AdvancedModelsRead(
    /** Null when this person may only read what is in force. */
    val residency: AdvancedResidency?,
    val offers: JSONObject?,
    val contacts: List<String>,
    val administration: String,
    val organisationOwn: AdvancedSetting?,
    val teamOwn: AdvancedSetting?,
)

private suspend fun readModels(session: AdminSession): AdvancedModelsRead {
    val team = session.viewer.teamId
    val manages = session.viewer.isOwnerOrAdmin
    val residency = if (team.isEmpty() && !manages) null else try {
        AdvancedResidency(session, session.get(advancedPath(
            "/api/v1/inference/residency", "scope" to if (team.isEmpty()) "organization" else "team", "teamId" to team,
        )))
    } catch (refusal: PageFailure) {
        if (advancedStatus(refusal) != 403) throw refusal
        null
    }
    val offers = if (residency == null && team.isNotEmpty()) session.get("/api/v1/inference/tiers") else null
    val contacts = if (residency == null) session.advancedAdministrators() else emptyList()
    var administration = "forbidden"
    var organisationOwn: AdvancedSetting? = null
    var teamOwn: AdvancedSetting? = null
    if (manages) try {
        administration = session.advancedAdministration()
        if (administration == "allowed") {
            organisationOwn = session.advancedSetting(OWN_COMPUTERS, "organization")
            if (team.isNotEmpty()) teamOwn = session.advancedSetting(OWN_COMPUTERS, "team", team)
        }
    } catch (cancelled: CancellationException) {
        throw cancelled
    } catch (refusal: Exception) {
        administration = if (advancedStatus(refusal) == 403) "forbidden" else "unavailable"
    }
    return AdvancedModelsRead(residency, offers, contacts, administration, organisationOwn, teamOwn)
}

/** The changes of this page, each asking first when it moves somebody. */
private class AdvancedModelChanges(
    val session: AdminSession, val actions: AdvancedActions, val settings: AdvancedResidency,
    val ask: (AdvancedConfirmCopy?, () -> Unit) -> Unit,
) {
    val rules = AdvancedModelRules(session)
    val team = session.viewer.teamName
    val teamId = session.viewer.teamId
    val idle get() = actions.busy == null

    private fun refusal(error: Exception, attempted: String? = null): String? {
        val organisation = rules.placeName(settings.organisationPlace)
        return when (advancedCode(error)) {
            "MODEL_LEVEL_ACCESS_LAST_LEVEL" -> session.adminText("aiModels.levels.access.lastLevel")
            "MODEL_LEVEL_ACCESS_LOOSER_THAN_ORGANISATION" ->
                session.adminText("aiModels.levels.access.looser", "team" to team)
            "MODEL_RESIDENCY_UNAVAILABLE" -> session.adminText(
                "aiModels.residency.refusedUnavailable",
                "residency" to (attempted?.let(rules::placeName) ?: organisation),
            )
            "SETTING_LOCKED_ABOVE" -> session.adminText(
                "aiModels.residency.refusedRequired", "residency" to organisation, "team" to team,
            )
            else -> null
        }
    }

    private fun savePlace(value: String?, applies: String, forTeam: Boolean) {
        val body = JSONObject().put("scope", if (forTeam) "team" else "organization")
            .put("value", value ?: JSONObject.NULL)
        if (forTeam) body.put("teamId", teamId)
        actions.run(
            "place", session.adminText("aiModels.residency.saveFailed"), recover = { refusal(it, applies) },
        ) {
            session.put("/api/v1/inference/residency", body)
            actions.refresh()
            actions.notice = session.adminText("aiModels.residency.saved", "residency" to rules.placeName(applies))
        }
    }

    fun organisationPlace(place: String) {
        if (place != settings.organisationPlace) ask(settings.confirmOrganisation(place)) {
            savePlace(place, place, forTeam = false)
        }
    }

    fun teamPlace(choice: String) {
        if (choice == settings.teamChoice) return
        val follow = choice == "follow"
        ask(settings.confirmTeam(choice, team)) {
            savePlace(choice.takeUnless { follow }, if (follow) settings.organisationPlace else choice, forTeam = true)
        }
    }

    fun required(next: Boolean) = ask(settings.confirmRequired(next)) {
        actions.run("required", session.adminText("aiModels.residency.saveFailed"), recover = { refusal(it) }) {
            session.put("/api/v1/inference/residency/required", JSONObject().put("required", next))
            actions.refresh()
            actions.notice = if (next) session.adminText("aiModels.residency.requireSaved")
                else session.adminText("aiModels.residency.releaseSaved")
        }
    }

    fun access(change: AdvancedAccessChange) {
        if (!idle) return
        if (change.access == "no_one" && settings.leavesNoLevel(change)) {
            actions.error = session.adminText("aiModels.levels.access.lastLevel")
            return
        }
        ask(settings.confirm(change, team)) { saveAccess(change) }
    }

    private fun saveAccess(change: AdvancedAccessChange) {
        val forTeam = change.level == "team"
        val body = JSONObject().put("access", change.access ?: JSONObject.NULL)
            .put("scope", if (forTeam) "team" else "organization").put("tier", change.tier)
        if (forTeam) body.put("teamId", teamId)
        val access = "access" to rules.accessName(change.access ?: "follow")
        val level = "level" to rules.tierName(change.tier)
        actions.run("access", session.adminText("aiModels.levels.access.saveFailed"), recover = { refusal(it) }) {
            session.put("/api/v1/inference/level-access", body)
            actions.refresh()
            actions.notice =
                if (forTeam) session.adminText("aiModels.levels.access.savedTeam", access, level, "team" to team)
                else session.adminText("aiModels.levels.access.saved", access, level)
        }
    }
}

@Composable
private fun AdvancedModelPolicy(session: AdminSession, refresh: Int) {
    val actions = rememberAdvancedActions(session)
    val rules = remember(session) { AdvancedModelRules(session) }
    var pending by remember { mutableStateOf<Pair<AdvancedConfirmCopy, () -> Unit>?>(null) }
    val team = session.viewer.teamName
    val teamId = session.viewer.teamId
    AdvancedRead(
        session, "models:$teamId", session.adminText("aiModels.residency.loadFailed"),
        version = refresh to actions.version, load = { readModels(session) },
    ) { state ->
        AdvancedNotice(when {
            teamId.isEmpty() -> session.adminText("aiModels.intro.organisation")
            state.residency == null -> session.adminText("aiModels.intro.reader", "team" to team)
            else -> session.adminText("aiModels.intro.manager", "team" to team)
        })
        if (state.residency == null) AdvancedNotice(
            session.adminText("operations.adminPages.modelsRefusal") + " " + advancedAsk(session, state.contacts),
        )
        AdvancedOutcome(actions)
        val changes = state.residency?.let { settings ->
            AdvancedModelChanges(session, actions, settings) { copy, run ->
                actions.error = null
                if (actions.busy == null) { if (copy == null) run() else pending = copy to run }
            }
        }
        if (changes != null) Places(changes)
        else if (state.offers != null) NessieSection {
            NessieListRow(
                session.adminText("aiModels.residency.title"),
                subtitle = rules.inForce(
                    state.offers.text("residency"), state.offers.advancedCount("surchargePercent"), team,
                ) + " " + rules.decidedBy(state.offers.text("residencySource"), team),
                subtitleLines = 10,
            )
        }
        Levels(session, rules, state, changes)
        if (session.viewer.isOwnerOrAdmin) OwnComputers(session, state, actions)
    }
    val asked = pending
    NessieSheet(asked?.first?.title.orEmpty(), asked != null, { pending = null }) {
        if (asked != null) {
            asked.first.lines.forEachIndexed { index, line ->
                key(index) { AdvancedText(line, NessieTextRole.Body, NessieColorRole.Ink) }
            }
            AdvancedButton(asked.first.action, variant = NessieButtonVariant.Primary) {
                pending = null
                asked.second()
            }
            AdvancedButton(session.adminText("aiModels.residency.confirm.cancel")) { pending = null }
        }
    }
}

@Composable
private fun Places(changes: AdvancedModelChanges) {
    val session = changes.session
    val settings = changes.settings
    val rules = changes.rules
    val editableTeam = settings.team != null && !settings.required && settings.editsTeam
    if (settings.editsOrganisation || editableTeam) {
        NessieSection(
            title = session.adminText("aiModels.residency.title"),
            footer = session.adminText("aiModels.residency.surchargeNote", "percent" to settings.regionPercent),
        ) {
            advancedPlaces.forEach { place ->
                key(place) {
                    NessieListRow(
                        rules.placeName(place), subtitle = settings.about(place), subtitleLines = 8,
                        meta = rules.priceTag(settings.surcharge(place), settings.available(place)),
                    )
                }
            }
        }
        if (session.viewer.superAdmin && advancedPlaces.any { !settings.available(it) }) {
            AdvancedButton(session.adminText("aiModels.residency.unavailableSetUp")) {
                session.open("/admin/advanced/models")
            }
        }
    }
    if (settings.editsOrganisation) {
        AdvancedChoice(
            if (settings.required) session.adminText("aiModels.residency.intro.organisationRequired")
            else session.adminText("aiModels.residency.intro.organisation"),
            settings.organisationPlace, changes::organisationPlace,
            advancedPlaces.filter { it == settings.organisationPlace || settings.available(it) }
                .map { NessieOption(it, rules.placeName(it)) },
            enabled = changes.idle,
        )
        if (!settings.organisation.optBoolean("chosen")) {
            AdvancedNotice(session.adminText("aiModels.residency.notChosen"))
        }
        NessieSection {
            NessieSwitchRow(
                session.adminText("aiModels.residency.require"), settings.required, changes::required,
                detail = if (settings.required) session.adminText(
                    "aiModels.residency.requireDetail.on",
                    "residency" to rules.placeName(settings.organisationPlace),
                ) else session.adminText("aiModels.residency.requireDetail.off"),
                isBusy = !changes.idle,
            )
        }
    }
    if (settings.team != null) TeamPlace(changes, settings.team, editableTeam)
}

@Composable
private fun TeamPlace(changes: AdvancedModelChanges, own: JSONObject, editable: Boolean) {
    val session = changes.session
    val settings = changes.settings
    val rules = changes.rules
    val title = session.adminText("aiModels.residency.teamTitle", "team" to changes.team)
    if (editable) {
        val follow = session.adminText(
            "aiModels.residency.follow.name", "residency" to rules.placeName(settings.organisationPlace),
        )
        AdvancedChoice(
            title, settings.teamChoice, changes::teamPlace,
            listOf(NessieOption("follow", follow)) +
                advancedPlaces.filter { it == settings.teamChoice || settings.available(it) }
                    .map { NessieOption(it, rules.placeName(it)) },
            enabled = changes.idle,
        )
    } else NessieSection {
        val place = own.text("effective")
        NessieListRow(
            title,
            subtitle = rules.inForce(place, settings.surcharge(place), changes.team) + " " +
                rules.decidedBy(own.text("source"), changes.team),
            subtitleLines = 10,
        )
    }
}

/** What each level runs on here, and who may choose it. */
@Composable
private fun Levels(
    session: AdminSession, rules: AdvancedModelRules, state: AdvancedModelsRead, changes: AdvancedModelChanges?,
) {
    val place = state.residency?.placeInForce ?: state.offers?.text("residency").orEmpty()
    if (place.isEmpty()) return
    val ladder = state.residency?.ladder(place) ?: state.offers?.rows("tiers").orEmpty()
    val name = rules.placeName(place)
    if (ladder.isEmpty()) {
        AdvancedNotice(session.adminText("aiModels.levels.none", "residency" to name), tone = NessieTone.Warning)
        return
    }
    val team = session.viewer.teamName
    AdvancedText(
        if (session.viewer.teamId.isEmpty()) session.adminText("aiModels.levels.introNoTeam", "residency" to name)
        else session.adminText("aiModels.levels.intro", "residency" to name, "team" to team),
    )
    val credits = (state.residency?.raw ?: state.offers)?.advancedNumber("referenceCredits")
    NessieSection(title = session.adminText("aiModels.levels.title")) {
        advancedTiers.forEach { tier ->
            key(tier) {
                val offer = ladder.firstOrNull { it.text("tier") == tier }
                val lines = if (offer == null) listOf(session.adminText("aiModels.levels.access.row.none"))
                    else listOfNotNull(
                        rules.tierAbout(tier), rules.estimate(offer, credits),
                        session.adminText(
                            "modelTiers.runsOnModel",
                            "model" to offer.text("displayName") + " · " + offer.text("providerDisplayName"),
                        ),
                        session.adminText("aiModels.levels.access.row.admins")
                            .takeIf { state.residency == null && offer.text("access") == "admins" },
                    )
                NessieListRow(rules.tierName(tier), subtitle = lines.joinToString("\n"), subtitleLines = 8)
            }
        }
    }
    if (changes != null) Rights(changes, advancedTiers.filter { tier -> ladder.any { it.text("tier") == tier } })
}

@Composable
private fun Rights(changes: AdvancedModelChanges, offered: List<String>) {
    val session = changes.session
    val settings = changes.settings
    val rules = changes.rules
    val team = "team" to changes.team
    val teamEdits = settings.team != null && !settings.required && settings.editsTeam
    offered.forEach { tier ->
        key(tier) {
            val level = "level" to rules.tierName(tier)
            val current = settings.organisationAccess(tier)
            val label = session.adminText("aiModels.levels.access.forOrganisation", level)
            if (settings.editsOrganisation) AdvancedChoice(
                label, current,
                { if (it != current) changes.access(AdvancedAccessChange("organisation", it, tier)) },
                advancedAccess.map { NessieOption(it, rules.accessName(it)) }, enabled = changes.idle,
            )
            else NessieSection { NessieValueRow(label, rules.accessName(current)) }
            if (teamEdits) {
                val chosen = settings.teamAccessChoice(tier)
                AdvancedChoice(
                    session.adminText("aiModels.levels.access.forTeam", level, team), chosen,
                    { choice ->
                        if (choice != chosen) {
                            changes.access(AdvancedAccessChange("team", choice.takeIf { it != "follow" }, tier))
                        }
                    },
                    settings.teamAccessChoices(tier).map { NessieOption(it, rules.accessName(it)) },
                    enabled = changes.idle,
                )
            }
        }
    }
    val controls = session.adminText("aiModels.levels.access.whatItControls")
    AdvancedNotice(
        if (settings.team == null) controls else listOf(
            if (settings.required) session.adminText("aiModels.levels.access.required")
            else session.adminText("aiModels.levels.access.teamRule", team),
            session.adminText("aiModels.levels.access.adminsMeans", team), controls,
        ).joinToString(" "),
    )
}

@Composable
private fun OwnComputers(session: AdminSession, state: AdvancedModelsRead, actions: AdvancedActions) {
    val title = session.adminText("aiModels.rows.ownComputers.title")
    val team = session.viewer.teamName
    fun save(value: Boolean, locked: Boolean, forTeam: String? = null) {
        actions.run("own", session.adminText("aiModels.rows.ownComputers.saveFailed")) {
            session.writeAdvancedSetting(
                OWN_COMPUTERS, if (forTeam == null) "organization" else "team", value, locked, forTeam,
            )
            actions.refresh()
            actions.notice = session.adminText("aiModels.rows.ownComputers.saved")
        }
    }
    val organisation = state.organisationOwn
    if (state.administration != "allowed" || organisation == null) {
        val forbidden = state.administration == "forbidden"
        NessieSection {
            NessieListRow(
                title, subtitleLines = 6,
                subtitle = if (forbidden) session.adminText("aiModels.rows.ownComputers.forbidden")
                    else session.adminText("aiModels.rows.ownComputers.unavailable"),
            )
        }
        if (!forbidden) AdvancedButton(session.adminText("common.retry")) { actions.refresh() }
        return
    }
    val busy = actions.busy != null
    NessieSection {
        val words = if (organisation.on) session.adminText("aiModels.rows.ownComputers.onEveryone")
            else session.adminText("aiModels.rows.ownComputers.off")
        NessieSwitchRow(
            title, organisation.on, { if (organisation.canEdit) save(it, organisation.lockedHere) },
            detail = session.adminText("aiModels.rows.ownComputers.what") + " " + words, isBusy = busy,
        )
        NessieSwitchRow(
            session.adminText("aiModels.rows.ownComputers.lock"), organisation.lockedHere,
            { if (organisation.canEdit) save(organisation.on, it) }, isBusy = busy,
        )
        val own = state.teamOwn
        if (!organisation.lockedHere && own != null) NessieSwitchRow(
            session.adminText("aiModels.rows.ownComputers.teamTitle", "team" to team), own.on,
            { if (own.canEdit) save(it, false, session.viewer.teamId) }, isBusy = busy,
            detail = when {
                own.setAtScope != "team" -> session.adminText("aiModels.rows.ownComputers.sameAsOrganisation")
                own.on -> session.adminText("aiModels.rows.ownComputers.onTeam", "team" to team)
                else -> session.adminText("aiModels.rows.ownComputers.offTeam", "team" to team)
            },
        )
    }
}
