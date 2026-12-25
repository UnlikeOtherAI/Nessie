package works.nessie.chat

import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import java.util.UUID
import kotlinx.coroutines.CancellationException
import org.json.JSONObject
import works.nessie.ui.*

/**
 * The review and progress of one connection, used in a sheet and on the connect page. [reconnect] is the
 * account to sign in again, instead of adding one. [personalOnly] means the connection is the person's own
 * and nobody else's, so the audience is not asked.
 */
@Composable
internal fun AppConnectFlow(
    session: AdminSession, app: JSONObject, initialScope: String = "user", reconnect: JSONObject? = null,
    personalOnly: Boolean = false, onClose: () -> Unit,
) {
    val slug = app.appsText("slug") ?: app.id
    val name = app.text("displayName")
    val scope = rememberCoroutineScope()
    val model = remember(slug) { AppConnectModel(session, scope, slug) }
    var audience by remember { mutableStateOf(AppAudienceDraft(choice = initialScope)) }
    var label by remember { mutableStateOf("") }
    var values by remember { mutableStateOf(emptyMap<String, String>()) }
    var errors by remember { mutableStateOf(emptyMap<String, String>()) }
    var computers by remember { mutableStateOf(emptyList<JSONObject>()) }
    val customId = remember { UUID.randomUUID().toString() }
    var technical by remember { mutableStateOf(false) }
    var addingKey by remember { mutableStateOf(false) }

    val isT3 = app.id == AppConnectCopy.DEV_T3_ID &&
        app.rows("connectionFields").any { it.text("key") == "instanceHost" }
    val signInFields = if (app.text("authMethod") == "oauth2" || app.optBoolean("fieldsBeforeConnect")) {
        app.rows("connectionFields")
    } else {
        emptyList()
    }
    val onlyMe = personalOnly || app.id == AppConnectCopy.SHOPIFY_ID ||
        (isT3 && computers.any { it.text("t3ConnectHost") == values["instanceHost"] })
    val effectiveScope = if (reconnect != null) {
        val stored = reconnect.text("scopeType")
        if (stored == "system" || stored == "organization") "team" else stored
    } else if (onlyMe) {
        "user"
    } else {
        audience.choice
    }
    val canShare = (reconnect?.optBoolean("canDisconnect") ?: true) &&
        app.text("authMethod") == "api_key" && effectiveScope != "user"
    val close = {
        model.stop()
        onClose()
    }

    LaunchedEffect(model) {
        if (reconnect != null) model.reconnect(reconnect.id)
        if (isT3 && reconnect == null) {
            try {
                val envelope = session.envelope("/api/v1/executors/dev/machines/t3-connect")
                val listed = envelope.obj("data").rows("computers")
                computers = listed.ifEmpty { envelope.rows("data") }
                val host = computers.firstOrNull()?.appsText("t3ConnectHost")
                if (values["instanceHost"] == null && host != null) values = values + ("instanceHost" to host)
            } catch (error: CancellationException) {
                throw error
            } catch (_: Exception) {
                computers = emptyList()
            }
        }
    }
    LaunchedEffect(model.fieldIssues) {
        if (model.fieldIssues.isNotEmpty()) errors = errors + model.fieldIssues
    }
    DisposableEffect(model) { onDispose { model.stop() } }

    val title = when {
        reconnect != null -> session.adminText("apps.connect.reconnectTitle", "name" to name)
        model.step == AppConnectStep.Form -> session.adminText("apps.connect.reviewTitle", "name" to name)
        else -> session.adminText("apps.connect.connectTitle", "name" to name)
    }
    fun begin() {
        val draft = if (onlyMe) AppAudienceDraft() else audience
        if (!draft.ready) return
        errors = AppConnectCopy.missing(signInFields, values)
        if (errors.isNotEmpty()) return
        val body = appsBody("scopeType" to draft.choice)
        if (draft.choice == "custom") {
            body.put("scopeId", customId)
            body.put("customAudience", draft.custom())
        } else if (draft.scopeId.isNotEmpty()) {
            body.put("scopeId", draft.scopeId)
        }
        val account = label.trim()
        if (account.isNotEmpty()) body.put("accountLabel", account)
        if (signInFields.isNotEmpty()) body.put("connectionFields", AppConnectCopy.values(signInFields, values))
        model.connect(body)
    }

    AppsStack {
        NessieSectionHeader(title)
        AppConnectCopy.publisher(session, app)?.let { AppsProse(it) }
        when (model.step) {
            AppConnectStep.Form -> if (reconnect != null) {
                NessieSpinner()
            } else {
                AppGuideRow(session, app.text("slug"))
                if (isT3 && computers.isNotEmpty()) {
                    NessieSection(title = session.adminText("dev.t3.columns.runsOn")) {
                        computers.forEach { computer ->
                            key(computer.id) {
                                val host = computer.text("t3ConnectHost")
                                NessieChoiceRow(
                                    appsLabel(computer), values["instanceHost"] == host,
                                    { values = values + ("instanceHost" to host) },
                                )
                            }
                        }
                    }
                }
                AppConnectionFields(session, app, signInFields, values, errors) { values = it }
                NessiePageMargin {
                    NessieFormField(session.adminText("apps.nativeTools.account")) {
                        NessieTextField(
                            label, { label = it }, placeholder = session.adminText("apps.nativeTools.account"),
                        )
                    }
                }
                NessieSection {
                    NessieListRow(
                        session.adminText("apps.connect.authentication"),
                        subtitle = AppConnectCopy.authExpectation(session, app),
                        meta = AppConnectCopy.authType(session, app), subtitleLines = 5,
                    )
                    if (onlyMe) {
                        NessieListRow(
                            session.adminText("apps.connect.audience"),
                            subtitle = session.adminText("apps.connect.justYou"),
                        )
                    }
                }
                if (!onlyMe) {
                    AppAudienceForm(session, audience) { audience = it }
                    if (audience.choice == "user") AppMandatorySettings(session, app.id)
                }
                AppsAction(
                    session.adminText("apps.connect.connectTitle", "name" to name),
                    variant = NessieButtonVariant.Primary, disabled = !onlyMe && !audience.ready, onClick = ::begin,
                )
                AppsAction(session.adminText("apps.connect.cancel"), onClick = close)
            }
            AppConnectStep.NeedsSecret -> if (addingKey) {
                AppSecretForm(
                    session, app, model.connectionId, canShare, values,
                    onCancel = { addingKey = false },
                    onSaved = {
                        addingKey = false
                        model.keySaved()
                    },
                )
            } else {
                NessiePageMargin { NessieNotice(session.adminText("apps.connect.keyIntro", "name" to name)) }
                AppsAction(session.adminText("apps.connect.addKey"), variant = NessieButtonVariant.Primary) {
                    addingKey = true
                }
                AppsAction(session.adminText("apps.connect.cancel"), onClick = close)
            }
            AppConnectStep.NeedsClient -> AppOwnClientForm(
                session, app, model, values, onValues = { values = it }, onCancel = close,
            )
            AppConnectStep.Connected -> {
                NessiePageMargin {
                    NessieNotice(
                        session.adminText("apps.connect.readyToUse", "name" to name), tone = NessieTone.Success,
                    )
                }
                AppsAction(
                    session.adminText("apps.connect.done"), variant = NessieButtonVariant.Primary, onClick = close,
                )
            }
            AppConnectStep.Failed -> {
                NessiePageMargin { NessieNotice(model.errorText(name), tone = NessieTone.Danger) }
                if (model.canRetry) {
                    AppsAction(
                        session.adminText("apps.connectFlow.tryAgain"), variant = NessieButtonVariant.Primary,
                        onClick = model::retry,
                    )
                }
                NessieSection {
                    NessieDisclosure(
                        session.adminText("apps.connect.technicalDetails"), technical, { technical = it },
                    ) {
                        AppsProse(appsJoin(model.errorCode, model.errorDetail))
                    }
                }
                AppsAction(session.adminText("apps.connect.cancel"), onClick = close)
            }
            else -> {
                AppConnectProgress(session, model, name) {
                    if (reconnect != null) close() else model.reset()
                }
            }
        }
    }
}

@Composable
private fun AppConnectProgress(session: AdminSession, model: AppConnectModel, name: String, onCancel: () -> Unit) {
    val step = model.step
    val steps = buildList {
        add(
            NessieStep(
                session.adminText("apps.connectFlow.checkingServer"),
                if (step == AppConnectStep.Probing) NessieStepState.Current else NessieStepState.Done,
            ),
        )
        if (model.requiresAuthorization) {
            val signing = when (step) {
                AppConnectStep.Authorizing -> NessieStepState.Current
                AppConnectStep.Probing -> NessieStepState.Pending
                else -> NessieStepState.Done
            }
            add(NessieStep(session.adminText("apps.connectFlow.signingIn", "provider" to name), signing))
        }
        add(
            NessieStep(
                session.adminText("apps.connectFlow.loadingCapabilities"),
                if (step == AppConnectStep.Verifying) NessieStepState.Current else NessieStepState.Pending,
            ),
        )
    }
    AppsProse(
        if (model.requiresAuthorization) session.adminText("apps.connect.signInAsked", "name" to name)
        else session.adminText("apps.connect.startingSignIn", "name" to name),
    )
    NessiePageMargin { NessieStepList(steps) }
    if (step == AppConnectStep.Authorizing) {
        AppsProse(
            session.adminText("apps.connect.waiting", "provider" to name) + "\n" +
                session.adminText("apps.connect.finishSignIn"),
        )
        if (model.slow) AppsProse(session.adminText("apps.connect.stillWaiting", "provider" to name))
        AppsAction(session.adminText("apps.connect.reopenSignIn"), onClick = model::reopen)
    }
    AppsAction(
        session.adminText("apps.connect.cancel"), disabled = step != AppConnectStep.Authorizing,
        onClick = onCancel,
    )
}
