package works.nessie.chat

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.text.input.KeyboardType
import org.json.JSONObject
import works.nessie.ui.*

/** A provider's own sign-in, offered in place of the password when the lookup chose it. */
internal class MailboxSignIn(
    val title: String,
    /** Whether the provider can be signed in to now. `discovery` is null while the address is being typed. */
    val offered: (address: String, discovery: JSONObject?) -> Boolean,
    /** Starts the sign-in. The address is a hint the provider may fill in. */
    val start: (address: String) -> Unit,
)

/** What every step after the lookup can do, and whether it may now. */
private class MailboxControls(
    val busy: Boolean,
    val ready: Boolean,
    val error: String?,
    val connect: () -> Unit,
    val manual: () -> Unit,
    val back: () -> Unit,
)

/**
 * The mailbox form of the web's `MailboxConnectionForm`, for a person's own mailbox: an address, then a
 * password, and only when the server cannot find the settings with those, one mail server, the one leg
 * still missing, and at last every setting typed by hand. Family's setup and the work app's accounts both
 * draw it. Nothing is posted that the person did not state.
 */
@Composable
internal fun MailboxConnectForm(
    session: PageSession,
    /** A mailbox is connected: the record the server made. */
    connected: (JSONObject) -> Unit,
    signIn: MailboxSignIn? = null,
    /** Opens the account a lookup found already connected, with what else the lookup said. */
    openExisting: ((JSONObject, JSONObject) -> Unit)? = null,
    /** Each change looks the address up again: a provider's own sign-in has just returned to the app. */
    relaunch: Int = 0,
    /** Told whether a request is on its way, so the host can hold its own door shut meanwhile. */
    onBusy: (Boolean) -> Unit = {},
) {
    val actions = rememberActions()
    var address by remember { mutableStateOf("") }
    /** What the lookup answered. */
    var found by remember { mutableStateOf<JSONObject?>(null) }
    var looked by remember { mutableStateOf(false) }
    var step by remember { mutableStateOf<MailboxStep>(MailboxStep.Password) }
    var values by remember { mutableStateOf(MailboxManualValues()) }
    var password by remember { mutableStateOf("") }
    var diagnosis by remember { mutableStateOf<MailboxDiagnosis?>(null) }
    val busy = actions.busy != null
    val email = address.trim()
    val current = step
    SideEffect { onBusy(busy) }

    /** The next rung of settings. What was typed stays; only the refusal goes. */
    fun manual() {
        diagnosis = null
        actions.clearError()
        step = MailboxStep.Manual
    }

    /** Back always returns to the address, and forgets the verdict that led past it. */
    fun back() {
        diagnosis = null
        actions.clearError()
        looked = false
    }

    /** Whether the step has what it needs before it can be posted. */
    fun ready(step: MailboxStep): Boolean = mailboxUsableAddress(email) && password.isNotEmpty() && when (step) {
        MailboxStep.Server -> values.server.isNotBlank()
        is MailboxStep.Leg -> values.text(step.leg, MailboxPart.Host).isNotBlank()
        else -> true
    }

    /** Where an address goes next (`nextMailboxOnboardingStep`), with the provider's confirmation taken as
     * given: a provider's own sign-in is drawn in its place and never comes here. */
    fun stepAfterLookup(answer: JSONObject): MailboxStep = when {
        answer.obj("ui").optBoolean("requiresAdvancedSettings") ||
            answer.obj("authentication").text("strategy") == "oauth2" -> MailboxStep.Unavailable
        answer.obj("ui").optBoolean("requiresProviderConfirmation") && answer.isNull("trustedImapSmtp") ->
            MailboxStep.Manual
        else -> MailboxStep.Password
    }

    fun lookUp() {
        actions.submitRecovering("mailbox-lookup", { failure ->
            // A lookup that failed is not a reason to stop: every setting can be typed by hand.
            if (!session.active()) "" else {
                step = MailboxStep.Manual
                session.mailboxFailureText(failure, session.mailboxWord("discoveryFailed"))
            }
        }) {
            val asked = JSONObject().put("email", email).put("scope", "user")
            val answer = session.post("$clientMarketingApi/mailbox-connections/discover", asked)
            step = stepAfterLookup(answer)
            found = answer
            looked = true
        }
    }

    fun connect() {
        if (!ready(current)) return
        val trusted = found?.optJSONObject("trustedImapSmtp")
        val body = mailboxPayload(current, email, password, values, diagnosis, trusted)
        val from = current
        actions.submitRecovering("mailbox-connect", { failure ->
            if (!session.active()) "" else {
                // The verdict says which endpoint failed; its detail stays out of the sentence, which the code picks.
                val verdict = MailboxDiagnosis.read((failure as? PageFailure)?.details)
                diagnosis = verdict
                step = mailboxStepAfterFailure(from, verdict)
                session.mailboxConnectFailureText(failure, verdict, session.mailboxWord("genericConnectError"))
            }
        }) {
            val record = session.post("$clientMarketingApi/mailbox-connections", body)
            require(record.id.isNotEmpty())
            password = ""
            connected(record)
        }
    }

    LaunchedEffect(relaunch) { if (relaunch > 0 && mailboxUsableAddress(email)) lookUp() }

    if (!looked) {
        Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(NessieSpace.s16)) {
            if (signIn?.offered(email, null) == true) {
                NessiePageMargin { NessieButton(signIn.title, { signIn.start(email) }, enabled = !busy) }
            }
            NessiePageMargin {
                NessieFormField(
                    session.mailboxWord("emailPrompt"),
                    error = if (address.isEmpty() || mailboxUsableAddress(email)) null
                    else session.mailboxWord("validEmail"),
                ) {
                    NessieTextField(
                        address, { address = it }, session.mailboxWord("emailPrompt"), enabled = !busy,
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Email),
                    )
                }
            }
            NessiePageMargin {
                NessieButton(
                    session.mailboxWord("continue"), ::lookUp, variant = NessieButtonVariant.Primary,
                    fullWidth = true, isLoading = busy, enabled = !busy && mailboxUsableAddress(email),
                )
            }
        }
        return
    }
    val answer = found
    if (answer != null && signIn?.offered(email, answer) == true) {
        // The lookup chose the provider's own sign-in: nothing else is asked for.
        NessiePageMargin {
            NessieButton(
                signIn.title, { signIn.start(email) }, variant = NessieButtonVariant.Primary, fullWidth = true,
            )
        }
        MailboxBack(session, busy, ::back)
        return
    }
    val existing = answer?.optJSONObject("existingConnection")
    if (answer != null && existing != null) {
        NessiePageMargin { NessieNotice(session.mailboxWord("existing")) }
        // A private account is already its owner's assistant's to work in; nothing more needs connecting.
        NessiePageMargin {
            NessieText(
                session.mailboxWord("existingAssistant"), role = NessieTextRole.Footnote,
                color = NessieColorRole.InkMuted,
            )
        }
        if (openExisting != null) {
            NessiePageMargin {
                NessieButton(
                    session.mailboxWord("openExisting"), { openExisting(existing, answer) },
                    variant = NessieButtonVariant.Primary, fullWidth = true,
                )
            }
        }
        MailboxBack(session, busy, ::back)
        return
    }
    val end = MailboxControls(busy, ready(current), actions.error, ::connect, ::manual, ::back)
    val change: (MailboxLeg, MailboxPart, String) -> Unit = { leg, part, text ->
        values = values.set(leg, part, text)
    }
    when (current) {
        MailboxStep.Password -> {
            val appPassword = answer?.obj("authentication")?.text("strategy") == "app_password"
            val trusted = answer?.isNull("trustedImapSmtp") == false
            MailboxHeading(
                session.mailboxWord(
                    if (appPassword) "appSpecificPassword" else if (trusted) "signInProvider" else "enterPassword",
                    "provider" to answer?.obj("ui")?.text("providerName").orEmpty(),
                ),
                email,
            )
            if (appPassword && answer != null) MailboxAppPasswordGuidance(session, answer)
            // An undiscoverable domain still asks for a password: the connect route finds the endpoints with it.
            if (!trusted && !appPassword) {
                NessiePageMargin {
                    NessieText(
                        session.mailboxWord("settingsFound"), role = NessieTextRole.Label,
                        color = NessieColorRole.InkMuted,
                    )
                }
            }
            MailboxNameField(session, values.label, { values = values.copy(label = it) }, !busy)
            MailboxPasswordField(session, password, { password = it }, !busy)
            MailboxStepEnd(session, end, session.mailboxWord("advancedSettings"))
        }
        MailboxStep.Server -> {
            MailboxHeading(session.mailboxWord("whereMail"), session.mailboxWord("portsExplain", "address" to email))
            NessiePageMargin {
                NessieFormField(
                    session.mailboxWord("mailServer"), isRequired = true, help = session.mailboxWord("serverHint"),
                ) {
                    NessieTextField(
                        values.server, { values = values.copy(server = it) }, session.mailboxWord("hostPlaceholder"),
                        enabled = !busy,
                    )
                }
            }
            MailboxPasswordField(session, password, { password = it }, !busy)
            MailboxUsernameField(session, values.username, email, { values = values.copy(username = it) }, !busy)
            MailboxNameField(session, values.label, { values = values.copy(label = it) }, !busy)
            MailboxStepEnd(session, end, session.mailboxWord("advanced"))
        }
        is MailboxStep.Leg -> MailboxLegStep(session, current.leg, values, diagnosis, change, end)
        MailboxStep.Manual -> {
            MailboxHeading(session.mailboxWord("manualTitle"), session.mailboxWord("manualHelp"))
            NessiePageMargin {
                NessieText(
                    session.mailboxWord("email"), role = NessieTextRole.Footnote, color = NessieColorRole.InkMuted,
                )
                NessieText(email)
            }
            MailboxNameField(session, values.label, { values = values.copy(label = it) }, !busy)
            for (leg in MailboxLeg.entries) MailboxServerSettings(session, leg, values, change, !busy)
            MailboxUsernameField(
                session, values.username, session.mailboxWord("usualEmail"),
                { values = values.copy(username = it) }, !busy,
            )
            MailboxPasswordField(session, password, { password = it }, !busy)
            NessiePageMargin {
                NessieText(
                    session.mailboxWord("encryptedConnectionOnly"), role = NessieTextRole.Footnote,
                    color = NessieColorRole.InkMuted,
                )
            }
            end.error?.let { MailboxRefusal(it) }
            NessiePageMargin {
                NessieButtonRow {
                    NessieButton(
                        session.mailboxWord("connect"), ::connect, variant = NessieButtonVariant.Primary,
                        isLoading = busy, enabled = !busy && end.ready,
                    )
                    MailboxBackButton(session, busy, end.back)
                }
            }
        }
        MailboxStep.Unavailable -> {
            val reason = answer?.obj("authentication")?.text("unavailableReason").orEmpty()
            // Why (`unavailableAuthenticationMessage`): the reason the server gave, else the provider's own line.
            val sentence = when (reason) {
                "not_configured" -> session.mailboxWord("providerNotConfigured")
                "not_supported" -> session.mailboxWord("providerNotSupported")
                else -> session.mailboxWord(
                    "secureCredentialNeeded", "provider" to answer?.obj("ui")?.text("providerName").orEmpty(),
                )
            }
            MailboxHeading(session.mailboxWord("emailSignInUnavailable"), sentence)
            end.error?.let { MailboxRefusal(it) }
            // The provider's own sign-in cannot be used here; settings typed by hand are the one way on.
            NessiePageMargin {
                NessieButton(
                    session.mailboxWord("advancedSettings"), ::manual, variant = NessieButtonVariant.Primary,
                    fullWidth = true, enabled = !busy,
                )
            }
            MailboxBack(session, busy, ::back)
        }
    }
}

/** A step's title and the sentence under it. */
@Composable
private fun MailboxHeading(title: String, subtitle: String?) {
    NessiePageMargin {
        NessieText(title, role = NessieTextRole.Title)
        if (subtitle != null) NessieText(subtitle, role = NessieTextRole.Label, color = NessieColorRole.InkMuted)
    }
}

@Composable
private fun MailboxRefusal(text: String) {
    NessiePageMargin { NessieNotice(text, tone = NessieTone.Danger) }
}

@Composable
private fun MailboxBackButton(session: PageSession, enabled: Boolean, back: () -> Unit) {
    NessieButton(session.mailboxWord("back"), back, variant = NessieButtonVariant.Plain, enabled = enabled)
}

@Composable
private fun MailboxBack(session: PageSession, enabled: Boolean, back: () -> Unit) {
    NessiePageMargin { MailboxBackButton(session, enabled, back) }
}

/** The refusal of the last attempt, then the step's actions: connect, the next rung of settings, and back. */
@Composable
private fun MailboxStepEnd(session: PageSession, end: MailboxControls, advanced: String) {
    end.error?.let { MailboxRefusal(it) }
    NessiePageMargin {
        NessieButtonRow {
            NessieButton(
                session.mailboxWord("connect"), end.connect, variant = NessieButtonVariant.Primary,
                isLoading = end.busy, enabled = !end.busy && end.ready,
            )
            NessieButton(advanced, end.manual, enabled = !end.busy)
            MailboxBackButton(session, !end.busy, end.back)
        }
    }
}

/** The optional human name of the mailbox identity (`MailboxConnectionIdentityFields` on the web). */
@Composable
private fun MailboxNameField(session: PageSession, label: String, change: (String) -> Unit, enabled: Boolean) {
    NessiePageMargin {
        NessieFormField(session.mailboxWord("nameConnection") + " (" + session.mailboxWord("optional") + ")") {
            NessieTextField(label, change, session.mailboxWord("workEmail"), enabled = enabled)
        }
    }
}

@Composable
private fun MailboxPasswordField(session: PageSession, password: String, change: (String) -> Unit, enabled: Boolean) {
    SecretOnScreen(password.isNotEmpty())
    NessiePageMargin {
        NessieFormField(session.mailboxWord("password"), isRequired = true) {
            NessieTextField(password, change, session.mailboxWord("password"), isSecure = true, enabled = enabled)
        }
    }
}

/** One username for both legs, the address unless the person says otherwise. */
@Composable
private fun MailboxUsernameField(
    session: PageSession, username: String, placeholder: String, change: (String) -> Unit, enabled: Boolean,
) {
    NessiePageMargin {
        NessieFormField(session.mailboxWord("username"), help = session.mailboxWord("sameCredentials")) {
            NessieTextField(username, change, placeholder, enabled = enabled)
        }
    }
}

/** One leg's server by hand: its host, and a port and a transport that may stay automatic. */
@Composable
private fun MailboxServerSettings(
    session: PageSession, leg: MailboxLeg, values: MailboxManualValues,
    change: (MailboxLeg, MailboxPart, String) -> Unit, enabled: Boolean,
) {
    val title = session.mailboxWord(if (leg == MailboxLeg.IMAP) "incoming" else "outgoing") +
        " " + session.mailboxWord("mailServer").lowercase()
    NessiePageMargin { NessieText(title, role = NessieTextRole.LabelStrong) }
    NessiePageMargin {
        NessieFormField(title) {
            NessieTextField(
                values.text(leg, MailboxPart.Host), { change(leg, MailboxPart.Host, it) },
                leg.wire + ".example.com", enabled = enabled,
            )
        }
    }
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(NessieSpace.s12)) {
        NessiePageMargin(Modifier.weight(1f)) {
            NessieFormField(session.mailboxWord("port")) {
                NessieTextField(
                    values.text(leg, MailboxPart.Port), { change(leg, MailboxPart.Port, it) },
                    session.mailboxWord("automatic"), enabled = enabled,
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                )
            }
        }
        NessiePageMargin(Modifier.weight(1f)) {
            NessieFormField(session.mailboxWord("security")) {
                NessieSelect(
                    session.mailboxWord("security"), values.text(leg, MailboxPart.Security),
                    { change(leg, MailboxPart.Security, it) },
                    listOf(
                        NessieOption("", session.mailboxWord("automatic")), NessieOption("tls", "TLS"),
                        NessieOption("starttls", "STARTTLS"),
                    ),
                    enabled = enabled,
                )
            }
        }
    }
}

/**
 * The third rung: the one server still missing. The other leg resolved, so the password is known to be
 * right and there is exactly one thing left to learn. The port is optional on purpose: empty runs the
 * sweep against the host given here. No transport is asked for: each of these ports has one.
 */
@Composable
private fun MailboxLegStep(
    session: PageSession, leg: MailboxLeg, values: MailboxManualValues, diagnosis: MailboxDiagnosis?,
    change: (MailboxLeg, MailboxPart, String) -> Unit, end: MailboxControls,
) {
    val direction = session.mailboxWord(if (leg == MailboxLeg.IMAP) "incoming" else "outgoing")
    val server = direction + " " + session.mailboxWord("mailServer").lowercase()
    val working = diagnosis?.leg(leg.other)?.host.orEmpty()
    MailboxHeading(
        server,
        session.mailboxWord(
            "legHelp",
            "action" to session.mailboxWord(if (leg == MailboxLeg.IMAP) "receives" else "sends"),
            "direction" to session.mailboxWord(if (leg == MailboxLeg.IMAP) "outgoing" else "incoming").lowercase(),
            "hostPart" to if (working.isEmpty()) "" else session.mailboxWord("legHostPart", "host" to working),
            "protocol" to leg.scheme,
        ),
    )
    NessiePageMargin {
        NessieFormField(server + " (" + leg.scheme + ")", isRequired = true) {
            NessieTextField(
                values.text(leg, MailboxPart.Host), { change(leg, MailboxPart.Host, it) },
                leg.wire + ".company.com", enabled = !end.busy,
            )
        }
    }
    NessiePageMargin {
        NessieFormField(
            session.mailboxWord("port"), help = session.mailboxWord("leavePort", "protocol" to leg.scheme),
        ) {
            NessieTextField(
                values.text(leg, MailboxPart.Port), { change(leg, MailboxPart.Port, it) },
                session.mailboxWord("automatic"), enabled = !end.busy,
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
            )
        }
    }
    MailboxStepEnd(session, end, session.mailboxWord("advanced"))
}

/** Where a person issues an app-specific password, with the page to do it when the provider's was checked. */
@Composable
private fun MailboxAppPasswordGuidance(session: PageSession, answer: JSONObject) {
    val urls = LocalUriHandler.current
    val account = answer.obj("ui").text("providerName")
    NessiePageMargin {
        NessieText(
            session.mailboxWord("appPasswordGuidance", "account" to account), role = NessieTextRole.Label,
            color = NessieColorRole.InkMuted,
        )
    }
    val page = mailboxAppPasswordPages[answer.text("provider")]
    if (page != null) {
        NessiePageMargin {
            NessieLink(session.mailboxWord("openAccount", "account" to account), { urls.openUri(page) })
        }
    }
}
