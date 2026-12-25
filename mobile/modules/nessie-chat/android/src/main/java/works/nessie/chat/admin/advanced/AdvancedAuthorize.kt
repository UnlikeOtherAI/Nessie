package works.nessie.chat

import android.net.Uri
import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

/** The steps of one browser sign-in. The server keeps them too, so closing the sheet never loses them. */
private class AdvancedAuthorization(
    val session: AdminSession, val request: String, val actions: AdvancedActions, val consent: AdvancedConsent,
) {
    var returning by mutableStateOf<String?>(null)
    var mailVersion by mutableIntStateOf(0)

    fun team(pending: JSONObject): AdvancedTeam? = AdvancedTeam.all(session.viewer).firstOrNull {
        it.id == pending.text("teamRef") && it.organizationId == pending.text("organizationRef")
    }

    fun label(pending: JSONObject): String = team(pending)?.label ?: pending.text("teamRef")

    fun isHere(pending: JSONObject): Boolean {
        val here = AdvancedTeam.current(session.viewer) ?: return false
        return pending.text("teamRef") in listOf(here.id, session.viewer.teamId) &&
            pending.text("organizationRef") == here.organizationId
    }

    fun decide(approve: Boolean) {
        val body = consent.decision(approve, session.viewer).put("requestId", request)
        write("decide") {
            val answer = session.post(AdvancedProgramRules.BASE + "authorization/decide", body)
            val address = answer.text("redirectTo")
            if (address.isNotEmpty()) leave(address)
            else {
                check(answer.rows("remaining").isNotEmpty())
                consent.mailboxes = emptySet()
                actions.refresh()
            }
        }
    }

    fun add(id: String, body: JSONObject) = write(id) {
        session.post(AdvancedProgramRules.BASE + "authorization/teams", body.put("requestId", request))
        consent.mailboxes = emptySet()
        actions.refresh()
    }

    fun finish(id: String) = write(id) {
        val body = JSONObject().put("requestId", request)
        val address = session.post(AdvancedProgramRules.BASE + "authorization/" + id, body).text("redirectTo")
        check(address.isNotEmpty())
        leave(address)
    }

    private fun leave(address: String) {
        returning = address
        session.openExternal(address)
    }

    /** Mailbox choices are signed for a while; refused ones are read again before the next try. */
    private fun write(id: String, work: suspend () -> Unit) = actions.run(
        id, session.adminText("settings.pairedAgents.decisionFailed"),
        recover = {
            if (advancedCode(it) == "MAILBOX_SELECTION_INVALID") {
                consent.mailboxes = emptySet()
                mailVersion++
            }
            null
        },
        work = work,
    )
}

/**
 * A program that signs in through the browser, such as ChatGPT or Claude: the decision, then the further teams,
 * then the way back to it.
 */
@Composable
internal fun AdvancedAuthorizeProgram(session: AdminSession, request: String, close: () -> Unit) {
    val actions = rememberAdvancedActions(session)
    val consent = remember(request) { AdvancedConsent() }
    val model = remember(request, actions) { AdvancedAuthorization(session, request, actions, consent) }
    val returning = model.returning
    if (returning != null) {
        AdvancedNotice(session.adminText("settings.pairedAgents.returnSent"), tone = NessieTone.Success)
        AdvancedButton(
            session.adminText(
                "settings.pairedAgents.openCallback", "host" to (Uri.parse(returning).host ?: returning),
            ),
        ) { session.openExternal(returning) }
        AdvancedButton(session.adminText("settings.pairedAgents.done"), onClick = close)
        return
    }
    AdvancedRead(
        session, "authorization-$request", session.adminText("settings.pairedAgents.invalidAuthorization"),
        version = actions.version,
        load = {
            val answer = session.get(advancedPath(AdvancedProgramRules.BASE + "authorization", "request" to request))
            if (consent.request == null) consent.ask(answer)
            answer
        },
    ) { answer ->
        if (answer.optJSONObject("progress") != null) AuthorizationSteps(model, answer)
        else {
            val busy = actions.busy != null
            AdvancedText(session.adminText("settings.pairedAgents.authorizeDescription"))
            AdvancedConsentControls(session, consent, busy)
            AdvancedOutcome(actions)
            AdvancedConsentDecision(session, consent, busy) { model.decide(it) }
            AdvancedButton(session.adminText("settings.pairedAgents.done"), onClick = close)
        }
    }
}

/** Every team the approval still reaches is added in that team's own session, with its own mailbox choice. */
@Composable
private fun AuthorizationSteps(model: AdvancedAuthorization, answer: JSONObject) {
    val session = model.session
    val actions = model.actions
    val progress = answer.obj("progress")
    val remaining = progress.rows("remaining")
    NessieSection(
        title = session.adminText("settings.pairedAgents.addingTeams", "client" to answer.text("clientName")),
    ) {
        progress.rows("recorded").forEach { team ->
            key(team.id) {
                NessieListRow(
                    team.text("name"),
                    accessory = NessieRowAccessory.Pill(
                        session.adminText("settings.pairedAgents.teamAdded"), NessieTone.Success,
                    ),
                )
            }
        }
        remaining.forEach { team ->
            key(team.text("teamRef")) {
                NessieListRow(
                    model.label(team),
                    accessory = NessieRowAccessory.Value(session.adminText("settings.pairedAgents.teamWaiting")),
                )
            }
        }
    }
    val next = remaining.firstOrNull()
    if (next == null) {
        AdvancedOutcome(actions)
        AdvancedButton(
            session.adminText("settings.pairedAgents.done"), variant = NessieButtonVariant.Primary,
            loading = actions.busy == "finish",
        ) { model.finish("finish") }
        return
    }
    if (remaining.any { model.isHere(it) }) AddHere(model, progress.optBoolean("mailRead"))
    else Elsewhere(model, next, answer.optBoolean("allTeams") || model.consent.allTeams)
    AdvancedButton(
        session.adminText("settings.pairedAgents.cancelConnecting"), variant = NessieButtonVariant.Plain,
        loading = actions.busy == "cancel",
    ) { model.finish("cancel") }
}

@Composable
private fun AddHere(model: AdvancedAuthorization, mail: Boolean) {
    val session = model.session
    val consent = model.consent
    if (mail) AdvancedMailChoices(
        session, model.request, consent.mailboxes, { consent.mailboxes = it }, model.actions.busy != null,
        version = model.mailVersion,
    )
    AdvancedOutcome(model.actions)
    AdvancedButton(
        when {
            !mail -> session.adminText(
                "settings.pairedAgents.addTeam", "team" to AdvancedTeam.currentName(session.viewer),
            )
            consent.mailboxes.isEmpty() -> session.adminText("settings.pairedAgents.mail.addTeamWithoutMail")
            else -> session.adminText("settings.pairedAgents.mail.addTeamWithMail")
        },
        variant = NessieButtonVariant.Primary, loading = model.actions.busy == "add",
    ) {
        val body = JSONObject()
        if (mail) body.put("mailboxSelections", consent.mailboxes.toList().advancedArray())
        model.add("add", body)
    }
}

@Composable
private fun Elsewhere(model: AdvancedAuthorization, next: JSONObject, everywhere: Boolean) {
    val session = model.session
    val name = model.label(next)
    val team = model.team(next)
    if (team != null) {
        AdvancedText(session.adminText("settings.pairedAgents.teamsDetail"))
        AdvancedOutcome(model.actions)
        AdvancedButton(
            session.adminText("settings.pairedAgents.addTeam", "team" to name),
            variant = NessieButtonVariant.Primary,
        ) { session.switchTeam(team.id) }
    } else {
        AdvancedNotice(
            session.adminText("settings.pairedAgents.teamBlocked", "team" to name), tone = NessieTone.Danger,
        )
        AdvancedOutcome(model.actions)
    }
    AdvancedButton(
        if (everywhere) session.adminText("settings.pairedAgents.skipTeamMail", "team" to name)
        else session.adminText("settings.pairedAgents.continueWithout", "team" to name),
        loading = model.actions.busy == "skip",
    ) { model.add("skip", JSONObject().put("skip", next.text("teamRef"))) }
}
