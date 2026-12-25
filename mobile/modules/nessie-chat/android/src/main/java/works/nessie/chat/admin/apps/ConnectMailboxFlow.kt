package works.nessie.chat

import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import org.json.JSONObject
import works.nessie.ui.*

internal val appsEmailKeyboard = KeyboardOptions(
    keyboardType = KeyboardType.Email, capitalization = KeyboardCapitalization.None, autoCorrectEnabled = false,
)

/** One address-first mailbox connection, for a person's own mail or a team's, inside its sheet. */
@Composable
internal fun ConnectMailboxFlow(
    session: AdminSession, scope: String, teamId: String = "", clientsOnly: Boolean = false,
    initialProvider: String? = null, onCancel: () -> Unit, onConnected: (JSONObject) -> Unit,
) {
    val work = rememberCoroutineScope()
    val model = remember(scope, teamId, clientsOnly, initialProvider) {
        ConnectMailboxModel(session, work, scope, teamId, clientsOnly, initialProvider)
    }
    model.onClose = onCancel
    model.onConnected = onConnected
    LaunchedEffect(model) { model.loadProviders() }
    LaunchedEffect(model, model.step, model.form.trimmedAddress) { model.addressRested() }

    AppsStack {
        ConnectMailboxFeedback(session, model)
        when (model.step) {
            ConnectMailboxStep.Start -> ConnectMailboxStart(session, model, onCancel)
            ConnectMailboxStep.Existing -> ConnectMailboxExisting(session, model, onCancel)
            ConnectMailboxStep.Confirmation -> ConnectMailboxConfirmation(session, model)
            ConnectMailboxStep.SharedCredential -> ConnectMailboxShared(session, model)
            ConnectMailboxStep.Password, ConnectMailboxStep.Server, ConnectMailboxStep.Leg,
            ConnectMailboxStep.Manual,
            -> ConnectMailboxCredentials(session, model)
        }
    }
}

@Composable
private fun ConnectMailboxFeedback(session: AdminSession, model: ConnectMailboxModel) {
    var details by remember { mutableStateOf(false) }
    model.notice?.let { NessiePageMargin { NessieNotice(it) } }
    AppsFailure(model.error)
    val lines = model.technicalDetails
    if (lines.isNotEmpty()) {
        NessieDisclosure(
            session.adminText("mailConnections.setup.technicalDetails"), details, { details = it },
        ) {
            AppsProse(lines.joinToString("\n"))
        }
    }
}

@Composable
private fun ConnectMailboxBack(session: AdminSession, model: ConnectMailboxModel) {
    AppsAction(
        session.adminText("mailConnections.setup.back"), disabled = model.busy, onClick = model::returnToAddress,
    )
}

@Composable
private fun ConnectMailboxStart(session: AdminSession, model: ConnectMailboxModel, onCancel: () -> Unit) {
    NessiePageMargin {
        NessieFormField(
            session.adminText("mailConnections.setup.email"),
            help = session.adminText("mailConnections.setup.emailPrompt"),
        ) {
            NessieTextField(
                model.form.address, { model.form = model.form.copy(address = it) }, placeholder = "",
                enabled = !model.busy, keyboardOptions = appsEmailKeyboard,
            )
        }
    }
    val discovery = model.discovery
    if (discovery != null) {
        NessiePageMargin {
            NessieNotice(
                session.adminText(
                    "mailConnections.setup.providerDetected",
                    "provider" to discovery.obj("ui").text("providerName"),
                ),
            )
        }
    } else if (model.discovering) {
        NessieSpinner(label = session.adminText("mailConnections.setup.lookingUp"))
    }
    AppsAction(
        if (model.submitting) session.adminText("mailConnections.setup.finding")
        else session.adminText("mailConnections.setup.continue"),
        variant = NessieButtonVariant.Primary, disabled = model.busy, onClick = model::continueFromAddress,
    )
    ConnectMailboxProviders(session, model)
    AppsAction(session.adminText("mailConnections.setup.cancel"), disabled = model.busy, onClick = onCancel)
}

@Composable
private fun ConnectMailboxProviders(session: AdminSession, model: ConnectMailboxModel) {
    var help by remember { mutableStateOf(false) }
    NessieSection(title = session.adminText("mailConnections.setup.chooseProvider")) {
        ConnectMailboxSignInRow(session, model, "google", "Google")
        ConnectMailboxSignInRow(session, model, "microsoft", "Microsoft")
        NessieListRow(
            "iCloud", onClick = { model.guide(session.adminText("mailConnections.setup.icloudNotice")) },
        )
        NessieListRow(
            session.adminText("mailConnections.setup.otherProvider"),
            onClick = { model.guide(session.adminText("mailConnections.setup.otherNotice")) },
        )
        NessieListRow(
            session.adminText("mailConnections.setup.help"),
            subtitle = if (help) session.adminText("mailConnections.setup.helpText") else null,
            subtitleLines = 8, onClick = { help = !help },
        )
    }
}

@Composable
private fun ConnectMailboxSignInRow(
    session: AdminSession, model: ConnectMailboxModel, provider: String, title: String,
) {
    val unavailable = model.providers[provider] == false
    NessieListRow(
        title,
        subtitle = if (unavailable) session.adminText("mailConnections.setup.notConfigured") else null,
        onClick = if (unavailable || model.busy) null else {
            {
                if (!model.clientsOnly && (provider == "google" || model.scope == "user")) {
                    model.signIn(provider)
                } else {
                    model.guide(session.adminText("mailConnections.setup.sharedNotice"))
                }
            }
        },
    )
}

@Composable
private fun ConnectMailboxExisting(session: AdminSession, model: ConnectMailboxModel, onCancel: () -> Unit) {
    val adoptable = model.discovery?.obj("existingConnection")?.optBoolean("adoptable") == true
    val detail = if (adoptable) {
        session.adminText("mailConnections.setup.adoptHelp")
    } else if (model.scope == "user") {
        session.adminText("mailConnections.setup.existingAssistant")
    } else {
        null
    }
    NessieSection {
        NessieListRow(
            if (adoptable) session.adminText("mailConnections.setup.adoptLead")
            else session.adminText("mailConnections.setup.existing"),
            subtitle = detail, titleLines = 3, subtitleLines = 8,
        )
    }
    AppsAction(
        if (adoptable) session.adminText("mailConnections.setup.adoptAction")
        else session.adminText("mailConnections.setup.openExisting"),
        variant = NessieButtonVariant.Primary, disabled = model.busy, loading = model.adopting,
    ) {
        if (adoptable) model.adopt() else model.openExisting()
    }
    AppsAction(session.adminText("mailConnections.setup.cancel"), disabled = model.busy, onClick = onCancel)
}

@Composable
private fun ConnectMailboxConfirmation(session: AdminSession, model: ConnectMailboxModel) {
    val result = model.discovery
    if (result != null) {
        val oauth = if (model.clientsOnly) null else ConnectMailboxRules.oauthProvider(result, model.scope)
        val provider = result.obj("ui").text("providerName")
        NessieSection {
            NessieListRow(
                session.adminText("mailConnections.setup.foundServices", "domain" to result.text("domain")),
                subtitle = session.adminText("mailConnections.setup.chooseConnection"), titleLines = 3,
                subtitleLines = 4,
            )
        }
        AppsAction(
            if (oauth != null) {
                session.adminText("mailConnections.setup.signInSecurely", "provider" to provider)
            } else {
                ConnectMailboxRules.methodLabel(session, result.obj("preferredConnector").text("type"))
            },
            variant = NessieButtonVariant.Primary, disabled = model.busy,
        ) { model.confirm(result) }
        NessieSection {
            NessieListRow(
                session.adminText("mailConnections.setup.differentSettings"),
                subtitle = session.adminText("mailConnections.setup.secureServerSettings"),
                accessory = NessieRowAccessory.Chevron, subtitleLines = 4,
                onClick = if (model.busy) null else model::showManual,
            )
        }
    }
    ConnectMailboxBack(session, model)
}

@Composable
private fun ConnectMailboxShared(session: AdminSession, model: ConnectMailboxModel) {
    val result = model.discovery
    if (result != null) {
        NessieSection {
            NessieListRow(
                session.adminText("mailConnections.setup.emailSignInUnavailable"),
                subtitle = ConnectMailboxRules.unavailableMessage(session, result), titleLines = 3,
                subtitleLines = 8,
            )
        }
        AppsAction(session.adminText("mailConnections.setup.advancedSettings"), onClick = model::showManual)
    }
    ConnectMailboxBack(session, model)
}
