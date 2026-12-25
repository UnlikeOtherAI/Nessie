package works.nessie.chat

import androidx.compose.runtime.Composable
import org.json.JSONObject
import works.nessie.ui.*

/** The password, one-server, one-leg and every-setting screens: each asks strictly more than the last. */
@Composable
internal fun ConnectMailboxCredentials(session: AdminSession, model: ConnectMailboxModel) {
    val step = model.step
    val required = session.adminText("common.required")
    ConnectMailboxLead(session, model)
    val result = model.discovery
    if (step == ConnectMailboxStep.Password && result != null) ConnectMailboxPasswordGuide(session, model, result)
    if (step == ConnectMailboxStep.Password || step == ConnectMailboxStep.Manual) {
        ConnectMailboxName(session, model)
    }
    if (step == ConnectMailboxStep.Manual) ConnectMailboxServers(session, model)
    if (step == ConnectMailboxStep.Server) ConnectMailboxServer(session, model)
    if (step == ConnectMailboxStep.Leg) ConnectMailboxLeg(session, model)
    if (step == ConnectMailboxStep.Manual || step == ConnectMailboxStep.Server) {
        ConnectMailboxUsername(session, model)
    }
    NessiePageMargin {
        NessieFormField(
            session.adminText("mailConnections.setup.password"),
            error = if (model.invalid == "password") required else null,
        ) {
            NessieTextField(
                model.form.password, { model.form = model.form.copy(password = it) }, placeholder = "", isSecure = true,
                hasError = model.invalid == "password", keyboardOptions = appsSecretKeyboard,
            )
        }
    }
    if (step == ConnectMailboxStep.Manual) {
        NessieSection {
            NessieListRow(
                session.adminText("mailConnections.setup.sameCredentials"),
                subtitle = session.adminText("mailConnections.setup.encryptedConnectionOnly"), titleLines = 3,
                subtitleLines = 8,
            )
        }
    }
    AppsAction(
        if (model.connecting) session.adminText("mailConnections.setup.connecting")
        else session.adminText("mailConnections.setup.connect"),
        variant = NessieButtonVariant.Primary, disabled = model.busy, loading = model.connecting,
        onClick = model::connect,
    )
    if (step != ConnectMailboxStep.Manual) {
        AppsAction(
            session.adminText("mailConnections.setup.advancedSettings"), disabled = model.busy,
            onClick = model::showManual,
        )
    }
    AppsAction(
        session.adminText("mailConnections.setup.back"), disabled = model.busy, onClick = model::returnToAddress,
    )
}

@Composable
private fun ConnectMailboxLead(session: AdminSession, model: ConnectMailboxModel) {
    if (model.step != ConnectMailboxStep.Manual) {
        NessieSection { NessieListRow(model.form.trimmedAddress) }
        return
    }
    NessieSection {
        NessieListRow(
            session.adminText("mailConnections.setup.manualTitle"),
            subtitle = session.adminText("mailConnections.setup.manualHelp"), subtitleLines = 6,
        )
    }
    val invalid = model.invalid == "address"
    NessiePageMargin {
        NessieFormField(
            session.adminText("mailConnections.setup.email"),
            error = if (invalid) session.adminText("mailConnections.setup.validEmail") else null,
        ) {
            NessieTextField(
                model.form.address, { model.form = model.form.copy(address = it) }, placeholder = "",
                hasError = invalid, keyboardOptions = appsEmailKeyboard,
            )
        }
    }
}

@Composable
private fun ConnectMailboxPasswordGuide(session: AdminSession, model: ConnectMailboxModel, result: JSONObject) {
    val app = result.obj("authentication").text("strategy") == "app_password" ||
        (model.clientsOnly && result.text("provider") == "google" &&
            ConnectMailboxRules.isGmail(model.form.trimmedAddress))
    if (!app) {
        NessiePageMargin {
            NessieNotice(
                if (ConnectMailboxRules.hasTrustedSettings(result)) {
                    session.adminText(
                        "mailConnections.setup.signInProvider",
                        "provider" to result.obj("ui").text("providerName"),
                    )
                } else {
                    session.adminText("mailConnections.setup.enterPassword")
                },
            )
        }
        return
    }
    val account = ConnectMailboxRules.appPasswordAccount(result)
    NessieSection {
        NessieListRow(
            session.adminText("mailConnections.setup.appSpecificPassword"),
            subtitle = session.adminText("mailConnections.setup.appPasswordGuidance", "account" to account),
            subtitleLines = 8,
        )
    }
    ConnectMailboxRules.appPasswordPage(result)?.let { url ->
        AppsAction(session.adminText("mailConnections.setup.openAccount", "account" to account)) {
            session.openExternal(url)
        }
    }
}

@Composable
private fun ConnectMailboxName(session: AdminSession, model: ConnectMailboxModel) {
    NessiePageMargin {
        NessieFormField(session.adminText("mailConnections.setup.nameConnection")) {
            NessieTextField(
                model.form.label, { model.form = model.form.copy(label = it) },
                placeholder = if (model.scope == "team") {
                    session.adminText("mailConnections.setup.supportInbox")
                } else {
                    session.adminText("mailConnections.setup.workEmail")
                },
            )
        }
    }
}

@Composable
private fun ConnectMailboxServers(session: AdminSession, model: ConnectMailboxModel) {
    MailServerFields(
        session, "imap", model.form.imapHost, { model.form = model.form.copy(imapHost = it) },
        model.form.imapPort, { model.form = model.form.copy(imapPort = it) },
        model.form.imapSecurity, { model.form = model.form.copy(imapSecurity = it) },
    )
    MailServerFields(
        session, "smtp", model.form.smtpHost, { model.form = model.form.copy(smtpHost = it) },
        model.form.smtpPort, { model.form = model.form.copy(smtpPort = it) },
        model.form.smtpSecurity, { model.form = model.form.copy(smtpSecurity = it) },
    )
}

@Composable
private fun ConnectMailboxServer(session: AdminSession, model: ConnectMailboxModel) {
    NessieSection {
        NessieListRow(
            session.adminText("mailConnections.setup.whereMail"),
            subtitle = session.adminText(
                "mailConnections.setup.portsExplain", "address" to model.form.trimmedAddress,
            ),
            subtitleLines = 8,
        )
    }
    val invalid = model.invalid == "server"
    NessiePageMargin {
        NessieFormField(
            session.adminText("mailConnections.setup.mailServer"),
            help = session.adminText("mailConnections.setup.serverHint"),
            error = if (invalid) session.adminText("common.required") else null,
        ) {
            NessieTextField(
                model.form.server, { model.form = model.form.copy(server = it) }, placeholder = "", hasError = invalid,
                keyboardOptions = appsAddressKeyboard,
            )
        }
    }
}

@Composable
private fun ConnectMailboxLeg(session: AdminSession, model: ConnectMailboxModel) {
    val leg = model.legToFix ?: return
    val diagnosis = model.diagnosis ?: return
    val imap = leg == "imap"
    val working = diagnosis.obj(if (imap) "smtp" else "imap")
    val protocolName = leg.uppercase()
    val direction = if (imap) {
        session.adminText("mailConnections.setup.outgoing")
    } else {
        session.adminText("mailConnections.setup.incoming")
    }
    val hostPart = working.appsText("host")?.let {
        session.adminText("mailConnections.setup.legHostPart", "host" to it)
    }.orEmpty()
    val action = if (imap) {
        session.adminText("mailConnections.setup.receives")
    } else {
        session.adminText("mailConnections.setup.sends")
    }
    NessiePageMargin {
        NessieNotice(
            session.adminText(
                "mailConnections.setup.legHelp",
                "action" to action, "direction" to direction.lowercase(session.page.copy.locale),
                "protocol" to protocolName, "hostPart" to hostPart,
            ),
        )
    }
    val invalid = model.invalid == "host"
    NessiePageMargin {
        NessieFormField(
            protocolName + " · " + session.adminText("mailConnections.setup.mailServer"),
            error = if (invalid) session.adminText("common.required") else null,
        ) {
            NessieTextField(
                if (imap) model.form.imapHost else model.form.smtpHost,
                {
                    model.form = if (imap) model.form.copy(imapHost = it) else model.form.copy(smtpHost = it)
                },
                placeholder = "", hasError = invalid, keyboardOptions = appsAddressKeyboard,
            )
        }
    }
    NessiePageMargin {
        NessieFormField(
            session.adminText("mailConnections.setup.port"),
            help = session.adminText("mailConnections.setup.leavePort", "protocol" to protocolName),
        ) {
            NessieTextField(
                if (imap) model.form.imapPort else model.form.smtpPort,
                {
                    model.form = if (imap) model.form.copy(imapPort = it) else model.form.copy(smtpPort = it)
                },
                placeholder = session.adminText("mailConnections.setup.automatic"),
                keyboardOptions = appsPortKeyboard,
            )
        }
    }
}

@Composable
private fun ConnectMailboxUsername(session: AdminSession, model: ConnectMailboxModel) {
    NessiePageMargin {
        NessieFormField(session.adminText("mailConnections.setup.username")) {
            NessieTextField(
                model.form.username, { model.form = model.form.copy(username = it) },
                placeholder = model.form.trimmedAddress.ifEmpty {
                    session.adminText("mailConnections.setup.usualEmail")
                },
                keyboardOptions = appsEmailKeyboard,
            )
        }
    }
}
