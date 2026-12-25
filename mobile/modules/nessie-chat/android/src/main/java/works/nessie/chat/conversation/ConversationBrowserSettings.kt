package works.nessie.chat

import androidx.compose.foundation.layout.*
import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

/**
 * What may be done with the browser besides opening it: a person's own has its notes and reset, an agent's its
 * sign-ins. A system agent has no browser of its own to manage, only the Chrome import.
 */
@Composable
internal fun BrowserRestSettings(
    session: PageSession, thread: String, doorway: BrowserDoorway, kind: String, rest: JSONObject,
    changed: () -> Unit,
) {
    val agent = doorway.agent
    if (agent == null) {
        key(kind) { BrowserDirectNotes(session, thread, kind, rest, changed) }
    } else if (!agent.optBoolean("systemManaged")) {
        BrowserAgentSettings(session, agent, thread, doorway.allowsImport, changed)
    } else if (doorway.allowsImport && agent.optBoolean("browserEnabled")) {
        var importing by remember(agent.id) { mutableStateOf(false) }
        NessieButton(session.copy("Import selected Chrome sign-ins"), { importing = true },
            size = NessieButtonSize.Compact)
        BrowserCookieImport(session, agent, thread, importing) { importing = false }
    }
}

/**
 * The browser an agent signs in with: whose account it runs on, what it is signed in to, and the two things a
 * person may do about it.
 */
@Composable
private fun BrowserAgentSettings(
    session: PageSession, agent: JSONObject, thread: String, allowsImport: Boolean, changed: () -> Unit,
) {
    val copy = session.copy
    val path = "/api/v1/executors/agents/${segment(agent.id)}/browser"
    val actions = rememberActions()
    var askReset by remember(agent.id) { mutableStateOf(false) }
    var importing by remember(agent.id) { mutableStateOf(false) }
    val read = readPageWithPolicy(path, actions.version, clearOnAccessLoss = true) { session.get(path) }
    val row = read.value?.optJSONObject("browser")
    // Before the team browser exists there is no row to ask; an ordinary team agent is the one that opens it.
    val team = row?.let { it.text("kind") == "team" }
        ?: (agent.text("visibility") != "private" && !agent.optBoolean("systemManaged"))
    NessieCard {
        when {
            row != null -> {
                BrowserAgentDetails(session, row, team)
                if (allowsImport && agent.text("visibility") == "private" && agent.optBoolean("browserEnabled")) {
                    NessieButton(copy("Import selected Chrome sign-ins"), { importing = true },
                        size = NessieButtonSize.Compact, enabled = !row.optBoolean("inUse"))
                }
                NessieButton(copy("Sign out & reset"), { askReset = true }, size = NessieButtonSize.Compact,
                    destructive = true, isLoading = actions.busy == "reset", enabled = !row.optBoolean("inUse"))
                NessieText(
                    if (row.optBoolean("inUse")) copy("The browser is open right now. Close it first.")
                    else copy("Clears every sign-in at once and starts the browser over. It does not sign the " +
                        "services themselves out: to do that fully, use each service’s own security page."),
                    role = NessieTextRole.Footnote, color = NessieColorRole.InkMuted)
            }
            read.value != null -> NessieText(
                if (team) copy("This team has no shared browser yet. It is created the first time one of the " +
                    "team’s agents — or you — opens it, and it keeps its sign-ins between runs.")
                else copy("You have no personal browser in this team yet. It is created the first time you, or " +
                    "one of your agents in your private conversation with it, opens it, and it keeps your " +
                    "sign-ins between runs."),
                color = NessieColorRole.InkMuted)
            read.failed -> NessieErrorState(copy("Couldn’t load this agent’s browser."),
                onRetry = actions::refresh, layout = NessieStateLayout.Inline)
            else -> NessieSpinner(label = copy("Loading…"))
        }
        actions.error?.let { NessieNotice(it, tone = NessieTone.Danger) }
    }
    NessieConfirm(
        askReset, if (team) copy("Reset the team browser?") else copy("Reset this agent’s browser?"),
        copy("Sign out & reset"), copy("Cancel"),
        onConfirm = {
            actions.submit("reset", copy("Couldn’t reset the browser.")) {
                session.exchange("$path/reset", "POST", JSONObject())
                actions.refresh()
                changed()
            }
        },
        onDismiss = { askReset = false },
        message = if (team) {
            copy("Every sign-in in the team browser is cleared for every agent of this team, and their saved " +
                "tabs go with it. The agents will have to be signed in again before they can reach those services.")
        } else {
            copy("Every sign-in in this browser is cleared, including ones other people added. The agent will " +
                "have to be signed in again before it can reach those services.")
        },
    )
    BrowserCookieImport(session, agent, thread, importing) { importing = false }
}

@Composable
private fun BrowserAgentDetails(session: PageSession, row: JSONObject, team: Boolean) {
    val copy = session.copy
    NessieText(
        if (team) copy("This is the team browser: every agent in this team uses it and its sign-ins, each in its " +
            "own tabs.")
        else copy("This is your personal browser in this team: your personal agents and the global agents use it " +
            "and your sign-ins, only in your private conversations with them, each in its own tabs."))
    val account = when (row.text("connectionScope")) {
        "platform" -> "Nessie supplies the cloud browser account."
        "organization" -> "Runs on the company Browserbase account."
        else -> "Runs on its owner’s personal Browserbase account."
    }
    val used = row.text("lastUsedAt")
    NessieText(
        copy(account) + " " + if (used.isEmpty()) copy("Never used yet.") else copy("Last used %@.", copy.date(used)),
        role = NessieTextRole.Footnote, color = NessieColorRole.InkMuted)
    if (row.optBoolean("inUse")) NessiePill(copy("Open now"), tone = NessieTone.Success)
    val logins = row.rows("logins")
    if (row.text("loginStatus") == "legacy_team_human") {
        NessieNotice(
            copy("This team browser is private until it is reset.") + " " +
                copy("It holds a sign-in nobody confirmed for the whole team. Its pages cannot be opened or " +
                    "viewed. Reset it to start the team browser over."),
            tone = NessieTone.Danger)
    } else if (logins.isEmpty()) {
        NessieText(
            if (team) copy("Not signed in to anything.")
            else copy("Not signed in to anything. When it needs a sign-in it will ask in chat, and you type into " +
                "the browser yourself."),
            color = NessieColorRole.InkMuted)
    } else {
        NessieSection(title = copy("Signed in to")) {
            logins.forEach { login ->
                val name = login.text("signedInByName").ifEmpty { copy("Someone") }
                val at = login.text("createdAt")
                NessieListRow(login.text("serviceHint"),
                    subtitle = if (at.isEmpty()) name else "$name · ${copy.date(at)}")
            }
        }
    }
}

/**
 * What a person's own chosen browser is for and who it is shared with, and, for a saved one, how a sign-in saved
 * there is removed.
 */
@Composable
private fun BrowserDirectNotes(
    session: PageSession, thread: String, kind: String, rest: JSONObject, changed: () -> Unit,
) {
    val copy = session.copy
    val actions = rememberActions()
    var askReset by remember { mutableStateOf(false) }
    val team = kind == "team"
    val about = when (kind) {
        "team" -> "The team browser. Sites you sign in to here are shared with the whole team: every agent of " +
            "this team can use them."
        "private" -> "A private window for a site you do not trust. Nothing is saved: no sign-ins and no tabs."
        else -> "Your personal browser. Sites you sign in to here stay signed in for your Personal Assistant and " +
            "your personal agents in your private conversations in this team, and for nobody else."
    }
    Column(verticalArrangement = Arrangement.spacedBy(NessieSpace.s8)) {
        NessieText(copy(about), color = NessieColorRole.InkMuted)
        if (kind != "private" && rest.optBoolean("hasBrowser")) {
            NessieButton(copy("Sign out & reset"), { askReset = true }, size = NessieButtonSize.Compact,
                destructive = true, isLoading = actions.busy == "reset", enabled = rest.optBoolean("canReset"))
            NessieText(
                if (team) copy("The team browser can be reset by anyone who signed it in, or by an organisation " +
                    "owner or admin.")
                else copy("Only you can reset your personal browser."),
                role = NessieTextRole.Footnote, color = NessieColorRole.InkMuted)
        }
        actions.error?.let { NessieNotice(it, tone = NessieTone.Danger) }
    }
    NessieConfirm(
        askReset, if (team) copy("Reset the team browser?") else copy("Reset your personal browser?"),
        copy("Sign out & reset"), copy("Cancel"),
        onConfirm = {
            actions.submit("reset", copy("Couldn’t reset the browser.")) {
                session.exchange("/api/v1/executors/threads/${segment(thread)}/browser/direct/reset", "POST",
                    cardJson("session" to kind))
                changed()
            }
        },
        onDismiss = { askReset = false },
        message = if (team) {
            copy("Every sign-in in the team browser is cleared for every agent of this team, and their saved " +
                "tabs go with it. The agents will have to be signed in again before they can reach those services.")
        } else {
            copy("Every sign-in in your personal browser is cleared, and your saved tabs go with it. Your agents " +
                "will need you to sign in again before they can reach those services.")
        },
    )
}
