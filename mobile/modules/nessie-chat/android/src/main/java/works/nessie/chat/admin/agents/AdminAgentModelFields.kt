package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.launch
import org.json.JSONObject
import works.nessie.ui.*

/** Whether the model an agent was given is gone. */
internal fun agentModelIsMissing(form: AdminAgentForm): Boolean =
    !form.loadingModels && form.selected == null && !form.draft.model.isEmpty
        && (if (form.draft.model.tier == null) !form.modelListUnread else form.tiers != null)

/** The model is there, but the agent's runs fail because it cannot answer. */
private fun agentModelIsFailing(form: AdminAgentForm): Boolean =
    form.agent?.value?.optBoolean("modelFailing") == true

private fun attentionWords(form: AdminAgentForm): String = when {
    !agentModelIsMissing(form) -> form.session.adminText("agentPage.about.modelFailing")
    form.draft.model.provider == "local/ollama" ->
        form.session.adminText("settingsConnections.localInference.binding.modelUnavailable")
    form.personalPlan -> form.session.adminText("settingsConnections.localInference.personalPlanUnavailable")
    else -> form.session.adminText("agentPage.about.modelUnavailable")
}

/** Why an agent cannot work: the model it was given is gone, or does not answer. */
@Composable
internal fun AdminAgentModelAttention(form: AdminAgentForm, canChoose: Boolean, choose: () -> Unit) {
    if (!agentModelIsMissing(form) && !agentModelIsFailing(form)) return
    AdminAgentNote(attentionWords(form), tone = NessieTone.Warning) {
        if (canChoose) {
            NessieButton(
                form.session.adminText("agentPage.about.chooseModel"), choose, size = NessieButtonSize.Compact,
            )
        }
    }
}

/** How capable an agent is: a level at a glance, or one exact model. */
@Composable
internal fun AdminAgentModelFields(
    form: AdminAgentForm,
    readOnly: Boolean = false,
    choosing: Boolean,
    onChoosing: (Boolean) -> Unit,
    more: Boolean,
    onMore: (Boolean) -> Unit,
) {
    val session = form.session
    val canChoose = !readOnly || form.modelOnly
    var lending by remember { mutableStateOf<AdminAgentOption?>(null) }
    if (form.loadingModels) {
        NessieSpinner(label = session.adminText("agentSetup.capability.loading"))
    } else {
        Levels(form, readOnly)
        ModelNotices(form)
        val selected = form.selected
        NessieSection {
            NessieListRow(
                session.adminText("agents.designer.model"),
                subtitle = selected?.label(session) ?: session.adminText("agents.designer.searchModels"),
                accessory = if (canChoose) NessieRowAccessory.Chevron else null, subtitleLines = 3,
                onClick = if (canChoose) ({ onChoosing(true) }) else null,
            )
        }
        if (selected != null) {
            if (form.needsReselect || form.awaitsLending) {
                AdminAgentNote(session.adminText("agents.designer.localReselect"), tone = NessieTone.Warning) {
                    NessieButton(
                        session.adminText("agents.designer.localReselectAction"),
                        { if (form.lends(selected)) lending = selected else form.save.choose(selected) },
                        size = NessieButtonSize.Compact, enabled = canChoose && !selected.disabled,
                    )
                }
            }
            AdminAgentLocalModel(form, selected)
        }
        val offer = form.thinkingOffer
        if (offer != null && !readOnly) Thinking(form, offer)
        AdminAgentMore(session, more, onMore) { if (readOnly) FixedChoices(form) else Choices(form) }
        Doorways(form)
    }
    NessieSheet(
        session.adminText("agents.designer.model"), choosing, { onChoosing(false) }, size = NessieSheetSize.Large,
    ) { AdminAgentModelPicker(form) { onChoosing(false) } }
    LendingQuestion(session, lending, { lending = null }) { form.save.choose(it, lent = true) }
}

/** Everyone's work with a team agent will use the owner's own plan, so they say yes to that first. */
@Composable
private fun LendingQuestion(
    session: AdminSession, option: AdminAgentOption?, dismiss: () -> Unit, lend: (AdminAgentOption) -> Unit,
) {
    // The dialog dismisses itself before it confirms, so the answer is about this option, not the state.
    if (option == null) return
    NessieConfirm(
        isPresented = true,
        title = session.adminText("settingsConnections.localInference.teamShare.ownTitle"),
        message = session.adminText(
            "settingsConnections.localInference.teamShare.ownBody", "computer" to option.computer,
        ),
        confirmTitle = session.adminText("settingsConnections.localInference.teamShare.ownConfirm"),
        cancelTitle = session.adminText("settingsConnections.localInference.teamShare.cancel"),
        onConfirm = { lend(option) },
        onDismiss = dismiss,
    )
}

@Composable
private fun Levels(form: AdminAgentForm, readOnly: Boolean) {
    val session = form.session
    val tiers = form.tiers
    val levels = form.levels
    if (!readOnly && levels.isNotEmpty()) {
        NessieSection(title = session.adminText("agentSetup.capability.title")) {
            for (level in levels) key(level.option.key) {
                NessieChoiceRow(
                    level.option.name, form.draft.model == level.option.key, { form.save.choose(level.option) },
                    detail = agentJoined(
                        level.option.note, tiers?.estimate(session, level.offer),
                        tiers?.runsOnLine(session, level.offer), separator = "\n",
                    ),
                    lockedReason = level.option.providerName.takeIf { level.option.isRestricted },
                )
            }
        }
    } else if (form.noTierOffered) {
        val named = "residency" to tiers?.residencyName(session).orEmpty()
        AdminAgentNote(
            if (tiers?.residency.isNullOrEmpty()) session.adminText("modelTiers.picker.noneAvailable")
            else session.adminText("modelTiers.picker.noneAvailableIn", named),
            tone = NessieTone.Warning,
        )
    }
}

@Composable
private fun ModelNotices(form: AdminAgentForm) {
    val session = form.session
    val scope = rememberCoroutineScope()
    if (form.retryingLevels) {
        NessieSpinner(label = session.adminText("agentSetup.capability.loading"))
    } else if (form.tiers == null) {
        NessieErrorState(
            session.adminText("agentPage.errors.levelsLoadFailed"), layout = NessieStateLayout.Inline,
            onRetry = { scope.launch { form.retryLevels() } },
        )
    }
    val problem = form.catalogueFailure
    if (form.privateModelsFailed) {
        NessieErrorState(
            session.adminText("agentPage.errors.privateModelsLoadFailed"), layout = NessieStateLayout.Inline,
            onRetry = { form.privateModelRetry++ },
        )
    } else if (problem != null && !form.retryingCatalogue) {
        NessieErrorState(
            problem, layout = NessieStateLayout.Inline,
            onRetry = { scope.launch { form.retryCatalogue() } },
        )
    } else if (form.modelListUnread) {
        NessieSpinner(label = session.adminText("agentSetup.capability.loading"))
    }
    val refusal = form.fundingRefusal
    if (refusal != null && !form.personalPlan) AdminAgentNote(refusal, tone = NessieTone.Danger)
    if (!form.modelOnly) {
        form.tiers?.keptNotice(session, form.selected?.tier, form.storedTier)?.let { AdminAgentNote(it) }
        if (form.tiers?.onlyForAdmins == true) {
            AdminAgentNote(session.adminText("modelTiers.levelAccess.allAdmins"))
        }
    }
    if (form.agent == null && agentModelIsMissing(form)) {
        AdminAgentNote(attentionWords(form), tone = NessieTone.Warning)
    }
}

@Composable
private fun Thinking(form: AdminAgentForm, offer: JSONObject) {
    val session = form.session
    val label = session.adminText("agents.thinking.label")
    val offered = AdminAgentThinking.offered(offer)
    val stored = form.draft.thinking
    AdminAgentField(label, help = AdminAgentThinking.hint(session, stored, offer)) {
        NessieSegmentedControl(
            label, stored.takeIf { it in offered } ?: AdminAgentThinking.Standard,
            { next -> form.save.edit(AdminAgentSetting.Thinking) { it.copy(thinking = next) } },
            offered.map { NessieOption(it, it.title(session)) },
        )
    }
}

private fun strategies(session: AdminSession) = listOf(
    NessieOption("standard", session.adminText("agentPage.config.contextStandard")),
    NessieOption("agent_managed", session.adminText("agentPage.config.contextManaged")),
)

private fun usesOwnModel(form: AdminAgentForm): Boolean = form.selected.let { it != null && it.tier == null }

/** The same choices for somebody who may only read them. */
@Composable
private fun FixedChoices(form: AdminAgentForm) {
    val session = form.session
    val draft = form.draft
    NessieSection {
        val effort = AdminAgentEffort.entries.firstOrNull { it.wire == draft.effort }
        if (effort != null && usesOwnModel(form)) {
            NessieValueRow(session.adminText("agentPage.config.effort"), effort.title(session))
        }
        NessieValueRow(
            session.adminText("agentPage.config.contextStrategy"),
            strategies(session).firstOrNull { it.value == draft.context }?.title ?: draft.context,
        )
        NessieValueRow(
            session.adminText("agents.designer.speech.voice"),
            draft.voice.ifEmpty { session.adminText("agents.designer.speech.deploymentDefault") },
        )
    }
}

@Composable
private fun Choices(form: AdminAgentForm) {
    val session = form.session
    if (usesOwnModel(form)) Effort(form)
    val context = session.adminText("agentPage.config.contextStrategy")
    AdminAgentField(context, help = session.adminText("agentPage.config.contextHelp")) {
        NessieSelect(
            context, form.draft.context,
            { next -> form.save.edit(AdminAgentSetting.Context) { it.copy(context = next) } }, strategies(session),
        )
    }
    val usual = session.adminText("agents.designer.speech.deploymentDefault")
    val fish = session.adminText("agents.designer.speech.providerFish")
    AdminAgentField(session.adminText("agents.designer.speech.voice")) {
        NessieSelect(
            usual, form.draft.voice,
            { next -> form.save.edit(AdminAgentSetting.Voice) { it.copy(voice = next) } },
            listOf(NessieOption("", usual)) + AdminAgentVoices.fish.map { NessieOption(it, it, detail = fish) } +
                AdminAgentVoices.described.map { (name, about) -> NessieOption(name, name, detail = about) },
        )
    }
}

/** The top effort belongs to personal plans, and to an agent that has it already. */
@Composable
private fun Effort(form: AdminAgentForm) {
    val session = form.session
    val label = session.adminText("agentPage.config.effort")
    val chosen = form.draft.effort
    val unfit = form.personalPlan && chosen == AdminAgentEffort.Off.wire
    val offered = AdminAgentEffort.entries.filter {
        when (it) {
            AdminAgentEffort.Max -> form.personalPlan || chosen == AdminAgentEffort.Max.wire
            AdminAgentEffort.Off -> !form.personalPlan
            else -> true
        }
    }
    AdminAgentField(
        label, error = if (unfit) session.adminText("agentPage.config.personalEffortRequired") else null,
    ) {
        NessieSelect(
            label, chosen, { next -> form.save.edit(AdminAgentSetting.Effort) { it.copy(effort = next) } },
            offered.map { NessieOption(it.wire, it.title(session), detail = it.hint(session)) }, hasError = unfit,
        )
    }
}

@Composable
private fun Doorways(form: AdminAgentForm) {
    val session = form.session
    val setsDefaults = session.viewer.superAdmin && form.noTierOffered
    if (form.personalPlan && !form.organizationModels && !setsDefaults) return
    NessieSection {
        if (!form.personalPlan) ConnectedAccounts(session)
        if (form.organizationModels) NessieListRow(
            session.adminText("agentPage.settings.aiModels"),
            leading = NessieRowLeading.Icon(NessieIconName.AiModels), accessory = NessieRowAccessory.Chevron,
            onClick = { session.open("/admin/models") },
        )
        if (setsDefaults) NessieListRow(
            session.adminText("agentSetup.capability.setDefaults"),
            leading = NessieRowLeading.Icon(NessieIconName.Settings), accessory = NessieRowAccessory.Chevron,
            onClick = { session.open("/admin/advanced/models") },
        )
    }
}

@Composable
private fun ConnectedAccounts(session: AdminSession, before: () -> Unit = {}) {
    NessieListRow(
        session.adminText("agentPage.settings.connectedAccounts"),
        leading = NessieRowLeading.Icon(NessieIconName.Connections), accessory = NessieRowAccessory.Chevron,
        onClick = {
            before()
            session.open("/admin/personal/accounts?tab=ai")
        },
    )
}

/** Every model that may be chosen, found by any part of its name. */
@Composable
private fun AdminAgentModelPicker(form: AdminAgentForm, close: () -> Unit) {
    val session = form.session
    var search by remember { mutableStateOf("") }
    var lending by remember { mutableStateOf<AdminAgentOption?>(null) }
    val rows = form.rows.filter { it.matches(search) }
    NessiePageMargin {
        NessieSearchField(search, { search = it }, placeholder = session.adminText("agents.designer.searchModels"))
    }
    if (rows.isEmpty()) {
        NessieEmptyState(session.adminText("agents.designer.noModelMatches"), icon = NessieIconName.Search)
    } else NessieSection {
        for (option in rows) key(option.key) {
            val unverified = option.availability == "unverified"
            NessieChoiceRow(
                option.title(session), form.selected?.key == option.key,
                {
                    if (form.lends(option)) lending = option else {
                        form.save.choose(option)
                        close()
                    }
                },
                detail = agentJoined(
                    option.detail(session),
                    if (unverified) session.adminText("settingsConnections.subscription.modelUnverified") else null,
                ),
                enabled = !option.disabled,
            )
        }
    }
    NessieSection { ConnectedAccounts(session, close) }
    LendingQuestion(session, lending, { lending = null }) { option ->
        form.save.choose(option, lent = true)
        close()
    }
}
