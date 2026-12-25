package works.nessie.chat

import android.content.ClipData
import android.content.ClipboardManager
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.input.KeyboardType
import kotlinx.coroutines.CancellationException
import org.json.JSONObject
import works.nessie.ui.*

/** Stores the key a connection signs in with. The key is cleared from the field as soon as it is sent. */
@Composable
internal fun AppSecretForm(
    session: AdminSession, app: JSONObject, connectionId: String, canShare: Boolean, values: Map<String, String>,
    onCancel: () -> Unit, onSaved: () -> Unit,
) {
    var secret by remember { mutableStateOf("") }
    var shared by remember { mutableStateOf(false) }
    var fields by remember {
        mutableStateOf(if (app.optBoolean("fieldsBeforeConnect")) values else emptyMap())
    }
    var errors by remember { mutableStateOf(emptyMap<String, String>()) }
    var missing by remember { mutableStateOf(false) }
    val write = rememberAppsWrite(session)
    val list = app.rows("connectionFields")
    fun save() {
        val key = secret.trim()
        missing = key.isEmpty()
        errors = AppConnectCopy.missing(list, fields)
        if (key.isEmpty() || errors.isNotEmpty()) return
        val body = appsBody("secret" to key, "shared" to (canShare && shared))
        if (list.isNotEmpty()) body.put("connectionFields", AppConnectCopy.values(list, fields))
        secret = ""
        write.run(session.adminText("apps.secret.saveError")) {
            try {
                session.post("/api/v1/integrations/mcp/instances/${segment(connectionId)}/secret", body)
                onSaved()
            } catch (error: PageFailure) {
                if (error.appsCode == "CONNECTION_FIELDS_INVALID") {
                    errors = errors + error.details?.rows("connectionFields").orEmpty()
                        .map { it.text("key") to it.text("code") }
                }
                throw error
            }
        }
    }
    NessieSectionHeader(session.adminText("apps.secret.title"))
    AppsProse(session.adminText("apps.secret.description"))
    AppGuideRow(session, app.text("slug"))
    AppConnectionFields(session, app, list, fields, errors) { fields = it }
    if (canShare) {
        NessiePageMargin {
            val title = session.adminText("apps.secret.audience")
            NessieFormField(title) {
                NessieSegmentedControl(
                    title, shared, { shared = it },
                    listOf(
                        NessieOption(false, session.adminText("apps.secret.personal")),
                        NessieOption(true, session.adminText("apps.secret.shared")),
                    ),
                )
            }
        }
    }
    AppsProse(
        when {
            !canShare -> session.adminText("apps.secret.personalOnly")
            shared -> session.adminText("apps.secret.sharedHelp")
            else -> session.adminText("apps.secret.personalHelp")
        },
    )
    NessiePageMargin {
        NessieFormField(
            session.adminText("apps.secret.keyLabel"), isRequired = true,
            error = if (missing) session.adminText("apps.secret.enterKey") else null,
        ) {
            NessieTextField(
                secret, { secret = it }, placeholder = session.adminText("apps.secret.keyLabel"), isSecure = true,
                hasError = missing, keyboardOptions = appsSecretKeyboard,
            )
        }
    }
    AppsFailure(write.failure)
    AppsAction(
        if (write.busy) session.adminText("apps.secret.saving") else session.adminText("apps.secret.save"),
        variant = NessieButtonVariant.Primary, loading = write.busy, onClick = ::save,
    )
    AppsAction(session.adminText("apps.connect.cancel"), disabled = write.busy, onClick = onCancel)
}

/** Keyboard for a key or password: nothing is corrected or remembered. */
internal val appsSecretKeyboard = KeyboardOptions(keyboardType = KeyboardType.Password, autoCorrectEnabled = false)

/** The person's own sign-in client, for an app that only accepts one registered by them. */
@Composable
internal fun AppOwnClientForm(
    session: AdminSession, app: JSONObject, model: AppConnectModel, values: Map<String, String>,
    onValues: (Map<String, String>) -> Unit, onCancel: () -> Unit,
) {
    var clientId by remember { mutableStateOf("") }
    var clientSecret by remember { mutableStateOf("") }
    var errors by remember { mutableStateOf(emptyMap<String, String>()) }
    var idMissing by remember { mutableStateOf(false) }
    var secretMissing by remember { mutableStateOf(false) }
    val context = LocalContext.current
    fun save() {
        val fields = app.rows("connectionFields")
        val id = clientId.trim()
        val secret = clientSecret.trim()
        errors = AppConnectCopy.missing(fields, values)
        idMissing = id.isEmpty()
        secretMissing = secret.isEmpty()
        if (errors.isNotEmpty() || id.isEmpty() || secret.isEmpty()) return
        val body = appsBody("clientId" to id, "clientSecret" to secret)
        if (fields.isNotEmpty()) body.put("connectionFields", AppConnectCopy.values(fields, values))
        clientSecret = ""
        model.saveClient(body)
    }
    AppsProse(AppConnectCopy.clientInstructions(session, app, model.serviceAccount))
    if (model.redirectUri.isNotEmpty()) {
        NessieSectionHeader(session.adminText("apps.ownClient.redirectUri"))
        NessiePageMargin { NessieCodeBlock(model.redirectUri) }
        AppsAction(session.adminText("common.copy")) {
            context.getSystemService(ClipboardManager::class.java)
                ?.setPrimaryClip(ClipData.newPlainText("", model.redirectUri))
        }
    }
    AppConnectionFields(session, app, app.rows("connectionFields"), values, errors, onValues)
    NessiePageMargin {
        NessieFormField(
            session.adminText("apps.ownClient.clientId"), isRequired = true,
            error = if (idMissing) session.adminText("common.required") else null,
        ) {
            NessieTextField(
                clientId, { clientId = it }, placeholder = session.adminText("apps.ownClient.clientId"),
                hasError = idMissing, keyboardOptions = appsAddressKeyboard,
            )
        }
    }
    NessiePageMargin {
        NessieFormField(
            session.adminText("apps.ownClient.clientSecret"), isRequired = true,
            help = session.adminText("apps.ownClient.secretNote"),
            error = if (secretMissing) session.adminText("common.required") else null,
        ) {
            NessieTextField(
                clientSecret, { clientSecret = it },
                placeholder = session.adminText("apps.ownClient.clientSecret"), isSecure = true,
                hasError = secretMissing, keyboardOptions = appsSecretKeyboard,
            )
        }
    }
    AppsAction(session.adminText("apps.ownClient.save"), variant = NessieButtonVariant.Primary, onClick = ::save)
    AppsAction(session.adminText("apps.connect.cancel"), onClick = onCancel)
}

/** Whether the team, the organisation or a project asks each member to connect this app. */
@Composable
internal fun AppMandatorySettings(session: AdminSession, appId: String) {
    var projects by remember { mutableStateOf(emptyList<JSONObject>()) }
    var projectId by remember { mutableStateOf("") }
    var turn by remember { mutableIntStateOf(0) }
    var state by remember { mutableStateOf(JSONObject()) }
    var ranks by remember { mutableStateOf(emptyMap<String, String>()) }
    val write = rememberAppsWrite(session)
    val path = "/api/v1/integrations/apps/${segment(appId)}/mandatory-actions"
    LaunchedEffect(turn) {
        try {
            val answer = session.get(path)
            state = answer
            if (answer.optBoolean("manageOrganization")) {
                projects = session.envelope("/api/v1/tasks/projects").rows("data")
            }
        } catch (error: CancellationException) {
            throw error
        } catch (_: Exception) {
            // Without an answer there is nothing to offer here.
        }
    }
    fun save(scope: String, required: Boolean, order: Int) {
        val body = appsBody("scopeType" to scope, "required" to required, "sortOrder" to order)
        if (scope == "project") body.put("projectId", projectId)
        write.run(session.adminText("apps.mandatory.saveError")) {
            session.put(path, body)
            ranks = ranks - scope
            turn++
        }
    }
    val manageTeam = state.optBoolean("manageTeam")
    val manageOrganization = state.optBoolean("manageOrganization")
    if (!manageTeam && !manageOrganization) return
    val control: @Composable (String) -> Unit = { scope ->
        val current = state.rows("rules").firstOrNull {
            it.text("scopeType") == scope && (scope != "project" || it.text("scopeId") == projectId)
        }
        val order = current?.optInt("sortOrder", 100) ?: 100
        val locked = scope == "project" && projectId.isEmpty()
        NessieSwitchRow(
            session.adminText("apps.mandatory.${scope}"), current != null,
            { if (!write.busy && !locked) save(scope, it, order) }, isBusy = write.busy,
        )
        if (current != null) {
            NessiePageMargin {
                NessieFormField(session.adminText("apps.mandatory.order")) {
                    NessieTextField(
                        ranks[scope] ?: order.toString(), { ranks = ranks + (scope to it) },
                        placeholder = order.toString(),
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                    )
                }
            }
            AppsAction(session.adminText("common.save"), disabled = write.busy) {
                val value = (ranks[scope] ?: order.toString()).toIntOrNull()
                if (value != null && value in 0..10000) save(scope, true, value)
            }
        }
    }
    NessieSection {
        if (manageTeam) control("team")
        if (manageOrganization) {
            control("organization")
            control("project")
        }
    }
    if (manageOrganization) {
        NessiePageMargin {
            val title = session.adminText("apps.connect.chooseProject")
            NessieFormField(title) {
                NessieSelect(
                    title, projectId, { projectId = it },
                    listOf(NessieOption("", title)) + projects.map { NessieOption(it.id, appsLabel(it)) },
                )
            }
        }
    }
    AppsProse(session.adminText("apps.mandatory.personal"))
    AppsFailure(write.failure)
}
