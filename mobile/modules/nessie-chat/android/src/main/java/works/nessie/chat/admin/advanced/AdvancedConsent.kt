package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

/** What a person decides when a program asks to work as them. Approvals start unticked and are ticked one by one. */
internal class AdvancedConsent {
    var request by mutableStateOf<JSONObject?>(null)
        private set
    var individual by mutableStateOf(false)
        private set
    var chosen by mutableStateOf(setOf<String>())
        private set
    var chosenApprovals by mutableStateOf(setOf<String>())
        private set
    var allTeams by mutableStateOf(false)
        private set
    var avatar by mutableStateOf(false)
    var mailboxes by mutableStateOf(setOf<String>())
    var mailVersion by mutableIntStateOf(0)
        private set

    fun recoverMailboxes(error: Exception, chooseAgain: String): String? {
        if (advancedCode(error) != "MAILBOX_SELECTION_INVALID") return null
        mailboxes = emptySet()
        mailVersion++
        return chooseAgain
    }

    private val offered: List<String>
        get() {
            val asked = request?.advancedStrings("requestedScopes").orEmpty()
            return AdvancedProgramRules.SCOPES.filter { it in asked }
        }
    val eligible get() = offered.filter { it !in AdvancedProgramRules.APPROVALS }
    val approvals get() = offered.filter { it in AdvancedProgramRules.APPROVALS }
    val granted get() = offered.filter { it in chosen || it in chosenApprovals }
    val readsMail get() = granted.any { it in AdvancedProgramRules.MAIL }

    fun ask(next: JSONObject) {
        request = next
        individual = false
        chosen = eligible.toSet()
        chosenApprovals = emptySet()
        allTeams = false
        avatar = false
        mailboxes = emptySet()
    }

    fun chooseIndividually(next: Boolean) {
        individual = next
        chosen = if (next) emptySet() else eligible.toSet()
    }

    fun chooseAll(all: Boolean) { chosen = if (all) eligible.toSet() else emptySet() }

    fun hold(scope: String, held: Boolean) {
        if (scope in AdvancedProgramRules.APPROVALS) {
            chosenApprovals = if (held) chosenApprovals + scope else chosenApprovals - scope
        } else chosen = if (held) chosen + scope else chosen - scope
    }

    fun reach(everywhere: Boolean) {
        avatar = false
        allTeams = everywhere
    }

    /** The avatar permission is offered only for the very team this person is looking at. */
    fun avatarTeam(viewer: AdminViewer): AdvancedTeam? {
        val offer = request?.optJSONObject("teamAvatarConsent") ?: return null
        val team = AdvancedTeam.current(viewer) ?: return null
        val offered = offer.text("teamId")
        val matches = if (viewer.isUoa) {
            team.id == offer.text("uoaTeamId") && (team.nessieId.isEmpty() || team.nessieId == offered)
        } else team.id == offered
        return team.takeIf {
            matches && !allTeams && offered == viewer.teamId && team.label.isNotEmpty() &&
                offer.text("organizationId") == viewer.organizationId && team.organizationName.isNotEmpty()
        }
    }

    fun decision(approve: Boolean, viewer: AdminViewer): JSONObject {
        val body = JSONObject().put("approve", approve).put("allTeams", approve && allTeams)
            .put("scopes", (if (approve) granted else emptyList()).advancedArray())
            .put(
                "mailboxSelections",
                (if (approve && readsMail) mailboxes.toList() else emptyList()).advancedArray(),
            )
        if (approve && avatar && avatarTeam(viewer) != null) {
            body.put("teamAvatarConsent", request?.obj("teamAvatarConsent")?.text("proof"))
        }
        return body
    }
}

/** Who asks, for how long, in which teams, and every permission it may be given. */
@Composable
internal fun AdvancedConsentControls(session: AdminSession, consent: AdvancedConsent, busy: Boolean) {
    val request = consent.request ?: return
    val copy = rememberAdvancedCopy(session)
    val program = request.text("clientName")
    val term = if (request.optBoolean("lastsWhileUsed")) {
        session.adminText("settings.pairedAgents.wantsToWorkWhileUsed")
    } else session.adminText(
        "settings.pairedAgents.wantsToWorkUntil", "date" to copy.day(request.text("credentialExpiresAt")),
    )
    NessieSection {
        NessieListRow(
            program + term, titleLines = 6, subtitleLines = 3,
            subtitle = session.adminText(
                "settings.pairedAgents.worksInTeam", "name" to session.viewer.displayName,
                "team" to AdvancedTeam.currentName(session.viewer),
            ),
        )
    }
    val host = request.text("redirectHost")
    AdvancedNotice(
        if (host.isEmpty()) session.adminText("settings.pairedAgents.verifyClient")
        else session.adminText("settings.pairedAgents.verifyRedirect", "host" to host),
        tone = NessieTone.Warning,
    )
    ConsentTeams(session, consent, request, busy)
    ConsentPermissions(session, consent, program, busy)
    if (consent.readsMail) AdvancedMailChoices(
        session, program, consent.mailboxes, { consent.mailboxes = it }, busy, version = consent.mailVersion,
    )
}

@Composable
private fun ConsentTeams(session: AdminSession, consent: AdvancedConsent, request: JSONObject, busy: Boolean) {
    val only = request.text("resourceTeamId")
    if (only.isNotEmpty()) {
        AdvancedNotice(session.adminText("settings.pairedAgents.singleTeam", "team" to only))
        return
    }
    val copy = rememberAdvancedCopy(session)
    NessieSection {
        NessieSwitchRow(
            session.adminText("settings.pairedAgents.allTeams"), consent.allTeams,
            { if (!busy) consent.reach(it) },
            detail = if (consent.allTeams) null else session.adminText(
                "settings.pairedAgents.singleTeam", "team" to AdvancedTeam.currentName(session.viewer),
            ),
        )
    }
    val others = AdvancedTeam.others(session.viewer)
    if (consent.allTeams) {
        AdvancedNotice(session.adminText("settings.pairedAgents.allTeamsWarning"), tone = NessieTone.Warning)
    } else if (others > 0) {
        AdvancedText(copy.adminCount("settings.pairedAgents.otherTeamsExcluded", others))
    }
}

@Composable
private fun ConsentPermissions(session: AdminSession, consent: AdvancedConsent, program: String, busy: Boolean) {
    val rules = remember(session) { AdvancedProgramRules(session) }
    val eligible = consent.eligible
    val approvals = consent.approvals
    val each = consent.individual || approvals.isNotEmpty()
    val all = consent.chosen.containsAll(eligible)
    if (eligible.isNotEmpty() && each) AdvancedButton(
        if (all) session.adminText("settings.pairedAgents.clearAll")
        else session.adminText("settings.pairedAgents.tickAll"),
        enabled = !busy,
    ) { consent.chooseAll(!all) }
    NessieSection {
        if (approvals.isEmpty()) NessieSwitchRow(
            session.adminText("settings.pairedAgents.allRequested"), !consent.individual,
            { if (!busy) consent.chooseIndividually(!it) },
            detail = session.adminText("settings.pairedAgents.chooseIndividually"),
        )
        if (each) eligible.forEach { scope ->
            key(scope) { Permission(session, rules, consent, scope, scope in consent.chosen, busy) }
        } else if (eligible.isNotEmpty()) NessieListRow(
            session.adminText("settings.pairedAgents.ableTo"), subtitleLines = 30,
            subtitle = eligible.joinToString(session.adminText("settings.pairedAgents.scopeSummary.separator")) {
                rules.label(it)
            },
        )
        approvals.forEach { scope ->
            key(scope) { Permission(session, rules, consent, scope, scope in consent.chosenApprovals, busy) }
        }
        consent.avatarTeam(session.viewer)?.let { team ->
            NessieSwitchRow(
                session.adminText("settings.pairedAgents.teamAvatar.label"), consent.avatar,
                { if (!busy) consent.avatar = it },
                detail = session.adminText(
                    "settings.pairedAgents.teamAvatar.detail", "program" to program, "team" to team.label,
                    "organization" to team.organizationName,
                ),
            )
        }
    }
}

@Composable
private fun Permission(
    session: AdminSession, rules: AdvancedProgramRules, consent: AdvancedConsent, scope: String, held: Boolean,
    busy: Boolean,
) {
    val templates = if (scope == "agents_write" && session.viewer.superAdmin) {
        " " + session.adminText("settings.pairedAgents.superUserTemplates")
    } else ""
    NessieSwitchRow(
        rules.label(scope), held, { if (!busy) consent.hold(scope, it) }, detail = rules.detail(scope) + templates,
    )
}

/** Which mailboxes of the team in use a program may read. None is ticked until the person ticks it. */
@Composable
internal fun AdvancedMailChoices(
    session: AdminSession, request: String, chosen: Set<String>, onChange: (Set<String>) -> Unit, busy: Boolean,
    version: Int = 0,
) {
    val rules = remember(session) { AdvancedProgramRules(session) }
    val team = AdvancedTeam.currentName(session.viewer)
    val latest by rememberUpdatedState(chosen)
    NessieSectionHeader(session.adminText("settings.pairedAgents.mail.chooseTitle", "team" to team))
    AdvancedNotice(
        session.adminText("settings.pairedAgents.mail.automatic") + " " +
            session.adminText("settings.pairedAgents.mail.retention"),
        tone = NessieTone.Warning,
    )
    AdvancedRead(
        session, "mail-choices-$request-$version", session.adminText("settings.pairedAgents.mail.loadFailed"),
        load = {
            val boxes = session.envelope(AdvancedProgramRules.BASE + "mailboxes").rows("data")
            onChange(latest.intersect(boxes.map { it.text("selectionToken") }.toSet()))
            boxes
        },
    ) { boxes ->
        if (boxes.isEmpty()) {
            NessieEmptyState(session.adminText("settings.pairedAgents.mail.noneToChoose", "team" to team))
        } else NessieSection {
            boxes.forEach { box ->
                val token = box.text("selectionToken")
                key(token) {
                    NessieChoiceRow(
                        box.text("label"), token in chosen,
                        { onChange(if (token in chosen) chosen - token else chosen + token) },
                        detail = rules.mailbox(box), kind = NessieChoiceKind.Multiple, enabled = !busy,
                    )
                }
            }
        }
    }
    AdvancedText(
        session.adminText("settings.pairedAgents.mail.later") + " " +
            session.adminText("settings.pairedAgents.mail.clientsHistory"),
    )
}

/** Allow or refuse. Allowing needs a team to work in and at least one permission. */
@Composable
internal fun AdvancedConsentDecision(
    session: AdminSession, consent: AdvancedConsent, busy: Boolean, decide: (Boolean) -> Unit,
) {
    val ready = session.viewer.raw.obj("context").text("projectId").isNotEmpty() && session.viewer.teamId.isNotEmpty()
    if (!ready) AdvancedNotice(session.adminText("settings.pairedAgents.chooseContext"), tone = NessieTone.Warning)
    AdvancedButton(session.adminText("settings.pairedAgents.dontAllow"), enabled = !busy) { decide(false) }
    AdvancedButton(
        if (busy) session.adminText("settings.pairedAgents.connecting")
        else session.adminText("settings.pairedAgents.allow"),
        variant = NessieButtonVariant.Primary, loading = busy, enabled = ready && consent.granted.isNotEmpty(),
    ) { decide(true) }
}

/** The code a program printed, then the decision on it. The code works once. */
@Composable
internal fun AdvancedPairProgram(session: AdminSession, code: String, close: () -> Unit) {
    val actions = rememberAdvancedActions(session)
    val consent = remember { AdvancedConsent() }
    var typed by remember { mutableStateOf(code) }
    var reviewing by remember { mutableStateOf("") }
    var invalid by remember { mutableStateOf(false) }
    var allowed by remember { mutableStateOf<Boolean?>(null) }
    val review = {
        val next = typed.uppercase().filter { !it.isWhitespace() && it != '-' }
        invalid = next.length != 8 || !next.all { it in 'A'..'Z' || it in '0'..'9' }
        if (!invalid) actions.run("review") {
            try {
                consent.ask(session.get(advancedPath(AdvancedProgramRules.BASE + "pending", "code" to next)))
                reviewing = next
            } catch (refusal: PageFailure) {
                if (advancedStatus(refusal) !in 400..499 || advancedStatus(refusal) == 401) throw refusal
                invalid = true
            }
        }
    }
    LaunchedEffect(Unit) { if (code.isNotEmpty() && reviewing.isEmpty()) review() }
    val decided = allowed
    if (decided != null) {
        AdvancedNotice(
            if (decided) session.adminText("settings.pairedAgents.allowed")
            else session.adminText("settings.pairedAgents.refused"),
            tone = NessieTone.Success,
        )
        AdvancedButton(
            session.adminText("settings.pairedAgents.done"), variant = NessieButtonVariant.Primary, onClick = close,
        )
    } else if (reviewing.isNotEmpty()) {
        AdvancedConsentControls(session, consent, actions.busy != null)
        AdvancedOutcome(actions)
        AdvancedConsentDecision(session, consent, actions.busy != null) { approve ->
            val body = consent.decision(approve, session.viewer).put("userCode", reviewing)
            actions.run(
                "decide", session.adminText("settings.pairedAgents.decisionFailed"), exactly = true,
                recover = { consent.recoverMailboxes(it, session.adminText("settings.pairedAgents.mail.chooseAgain")) },
            ) {
                session.post(AdvancedProgramRules.BASE + "decide", body)
                allowed = approve
            }
        }
    } else {
        AdvancedText(session.adminText("settings.pairedAgents.dialogDescription"))
        AdvancedInput(
            session.adminText("settings.pairedAgents.code"), typed, {
                typed = it
                invalid = false
            },
            required = true, code = true,
            error = if (invalid) session.adminText("settings.pairedAgents.invalidCode") else null,
        )
        AdvancedOutcome(actions)
        AdvancedButton(
            session.adminText("settings.pairedAgents.reviewCode"), variant = NessieButtonVariant.Primary,
            loading = actions.busy != null,
        ) { review() }
    }
}
