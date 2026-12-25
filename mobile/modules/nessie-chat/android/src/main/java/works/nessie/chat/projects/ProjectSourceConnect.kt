package works.nessie.chat

import android.net.Uri
import android.util.Log
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.text.input.KeyboardType
import java.util.UUID
import org.json.JSONObject
import works.nessie.ui.*

private data class SourceWays(val providers: List<JSONObject>, val connections: List<JSONObject>)

private const val SOURCES_BASE = "/api/v1/tasks/board-sources"

private fun JSONObject.offersSignIn(): Boolean {
    val methods = optJSONArray("methods") ?: return false
    return (0 until methods.length()).any { methods.optString(it) == "oauth" }
}

/** Connect an account, then choose which of its containers feeds this board. */
@Composable
internal fun ProjectSourceConnect(settings: BoardSettings, provider: String, connected: (String) -> Unit) {
    val session = settings.session
    val actions = rememberActions()
    val browser = LocalUriHandler.current
    val host = LocalClientsAccountAuthorization.current
    var chosen by remember { mutableStateOf("") }
    var containerKey by remember { mutableStateOf("") }
    var keyProvider by remember { mutableStateOf("") }
    var values by remember { mutableStateOf(emptyMap<String, String>()) }

    fun leaveKeyForm() {
        keyProvider = ""
        values = emptyMap()
        actions.clearError()
    }

    /** The server words why a key was refused; anything else is said in the web's words. */
    fun attempt(id: String, failure: String, work: suspend () -> Unit) {
        actions.submitRecovering(id, { error ->
            Log.i("NessieProjects", "A source was not connected", error)
            (error as? PageFailure)?.detail?.text("message")?.ifEmpty { null } ?: session.proj(failure)
        }, work)
    }

    /**
     * The sign-in happens in the system browser and comes back to this app. Only a return carrying the state
     * value started here is believed.
     */
    fun signIn(tool: String) = attempt("sign-in", "sourceSettings.signInError") {
        val app = host ?: throw PageFailure("CONSENT_FAILED")
        val state = UUID.randomUUID().toString()
        val native = JSONObject().put("app", app.app).put("transport", "session").put("state", state)
        val url = session.exchange(
            "$SOURCES_BASE/connections/${segment(tool)}/start", "POST", JSONObject().put("nativeReturn", native),
        ).obj("data").text("authorizeUrl")
        if (!url.startsWith("https://")) throw PageFailure("CONSENT_FAILED")
        // Closing the browser is no failure; the accounts are read again either way.
        val back = app.authenticate(url, state)?.let(Uri::parse)
        if (back != null) {
            val accepted = AccountConnections.callbackValid(back, app.scheme, tool, state) &&
                "connected" in back.queryParameterNames
            if (!accepted) throw PageFailure("CONSENT_FAILED")
        }
        actions.refresh()
    }

    val read = readPage("ways" to provider, actions.version) {
        SourceWays(
            session.projRows("$SOURCES_BASE/providers")
                .filter { provider.isEmpty() || it.text("provider") == provider },
            session.projRows("$SOURCES_BASE/connections").filter {
                it.optBoolean("isOwnedByViewer") && it.text("status") == "active" &&
                    (provider.isEmpty() || it.text("provider") == provider)
            },
        )
    }
    val ways = read.value
    // A sign-in can also finish on the web, so coming back reads the accounts again.
    RefreshVisiblePage(session, actions.busy != null, refresh = actions::refresh)
    val connectionId = chosen.ifEmpty { ways?.connections?.firstOrNull()?.id.orEmpty() }
    val containers = readPage("containers" to connectionId, actions.version) {
        if (connectionId.isEmpty()) emptyList()
        else session.projRows("$SOURCES_BASE/connections/${segment(connectionId)}/containers")
    }

    Column(verticalArrangement = Arrangement.spacedBy(NessieSpace.s16)) {
        NessiePageMargin {
            NessieNotice(session.proj("sourceSettings.connectDescription"))
        }
        actions.error?.let { message ->
            NessiePageMargin { NessieNotice(message, tone = NessieTone.Danger) }
        }
        if (containers.failed) {
            NessiePageMargin {
                NessieNotice(
                    session.proj("sourceSettings.attachError"), tone = NessieTone.Danger,
                )
            }
        }
        val entry = ways?.providers?.firstOrNull { it.text("provider") == keyProvider }
        when {
            ways == null && read.loading -> NessieSkeleton(variant = NessieSkeletonVariant.Detail)
            ways == null -> NessieErrorState(session.proj("boardSettings.sourcesError"), onRetry = actions::refresh)
            ways.providers.isEmpty() && ways.connections.isEmpty() -> NessieEmptyState(
                session.proj("sourceSettings.noToolsTitle"),
                message = session.proj("sourceSettings.noToolsBody"), icon = NessieIconName.Link,
            )
            entry != null -> {
                val form = entry.obj("apiKeyForm")
                val github = keyProvider == "github"
                form.rows("fields").forEach { field ->
                    val key = field.text("key")
                    val token = github && key == "token"
                    val label = if (token) session.proj("sourceSettings.githubTokenLabel") else field.text("label")
                    NessiePageMargin {
                        NessieFormField(
                            label,
                            help = if (token) {
                                session.proj("sourceSettings.githubTokenHelp")
                            } else {
                                field.text("help").ifEmpty { null }
                            },
                        ) {
                            val kind = field.text("kind")
                            if (kind == "secret") SecretOnScreen(!values[key].isNullOrEmpty())
                            NessieTextField(
                                values[key].orEmpty(), { values = values + (key to it) },
                                field.text("placeholder").ifEmpty { label },
                                isSecure = kind == "secret",
                                keyboardOptions = KeyboardOptions(
                                    keyboardType = when (kind) {
                                        "email" -> KeyboardType.Email
                                        "url" -> KeyboardType.Uri
                                        "secret" -> KeyboardType.Password
                                        else -> KeyboardType.Text
                                    }
                                ),
                            )
                        }
                    }
                }
                val createUrl = form.text("createUrl")
                if (createUrl.startsWith("https://")) {
                    NessieSection(title = session.proj("sourceSettings.makeOneAt")) {
                        NessieListRow(
                            if (github) session.proj("sourceSettings.githubTokenCreate") else form.text("createLabel"),
                            leading = NessieRowLeading.Icon(NessieIconName.ExternalLink, NessieTone.Accent),
                            onClick = { browser.openUri(createUrl) },
                        )
                    }
                }
                NessiePageMargin {
                    NessieButton(
                        session.proj("sourceSettings.connectProvider", "provider" to projectsProviderName(keyProvider)),
                        onClick = {
                            attempt("key", "sourceSettings.keyError") {
                                val made = session.exchange(
                                    "$SOURCES_BASE/connections/${segment(keyProvider)}/api-key", "POST",
                                    JSONObject().put("values", JSONObject(values as Map<*, *>)),
                                ).obj("data")
                                // The key is not kept a moment longer than the request needed it.
                                leaveKeyForm()
                                chosen = made.text("connectionId")
                                containerKey = ""
                                actions.refresh()
                            }
                        }, variant = NessieButtonVariant.Primary,
                        fullWidth = true, isLoading = actions.busy == "key",
                    )
                }
                NessiePageMargin {
                    NessieButton(
                        session.proj("common.back"), onClick = ::leaveKeyForm,
                        variant = NessieButtonVariant.Plain, fullWidth = true,
                    )
                }
            }
            else -> {
                NessiePageMargin {
                    NessieFormField(
                        session.proj("sourceSettings.account"),
                        help = session.proj("sourceSettings.accountHelp"),
                    ) {
                        if (ways.connections.isEmpty()) {
                            NessieNotice(session.proj("sourceSettings.noAccount"))
                        } else {
                            NessieSelect(
                                session.proj("sourceSettings.account"),
                                value = connectionId,
                                onChange = {
                                    chosen = it
                                    containerKey = ""
                                },
                                options = ways.connections.map {
                                    NessieOption(
                                        it.id,
                                        projDetails(
                                        projectsProviderName(it.text("provider")), it.text("externalAccountId"),
                                    ),
                                    )
                                },
                            )
                        }
                    }
                }
                NessieSection {
                    ways.providers.forEach { way ->
                        val tool = way.text("provider")
                        val name = projectsProviderName(tool)
                        if (way.optJSONObject("apiKeyForm") != null) {
                            val words = when {
                                tool != "github" -> "sourceSettings.providerWithKey"
                                ways.connections.isEmpty() -> "sourceSettings.providerWithToken"
                                else -> "sourceSettings.anotherProviderWithToken"
                            }
                            NessieListRow(
                                session.proj(words, "provider" to name),
                                accessory = NessieRowAccessory.Chevron,
                                onClick = {
                                    leaveKeyForm()
                                    keyProvider = tool
                                },
                            )
                        }
                        if (way.offersSignIn()) {
                            NessieListRow(
                                session.proj("sourceSettings.signInProvider", "provider" to name),
                                accessory = NessieRowAccessory.Chevron,
                                onClick = { signIn(tool) },
                            )
                        }
                    }
                }
                if (connectionId.isNotEmpty()) {
                    val offered = containers.value.orEmpty()
                    NessiePageMargin {
                        NessieFormField(session.proj("sourceSettings.whatToBringIn")) {
                            NessieSelect(
                                session.proj("sourceSettings.choose"),
                                value = containerKey,
                                onChange = { containerKey = it },
                                options = listOf(NessieOption("", session.proj("sourceSettings.choose"))) +
                                    offered.map {
                                        NessieOption(it.text("key"), projDetails(it.text("label"), it.text("hint")))
                                    },
                            )
                        }
                    }
                    NessiePageMargin {
                        NessieButton(
                            session.proj("sourceSettings.addSource"),
                            onClick = {
                                val container = offered.firstOrNull { it.text("key") == containerKey }
                                    ?: return@NessieButton
                                attempt("attach", "sourceSettings.attachError") {
                                    val made = session.exchange(
                                        "${settings.projectPath}/sources", "POST",
                                        JSONObject().put("boardId", settings.boardId).put("connectionId", connectionId)
                                            .put("container", container.obj("container"))
                                            .put("name", container.text("label")),
                                    ).obj("data")
                                    settings.actions.refresh()
                                    connected(made.id)
                                }
                            }, variant = NessieButtonVariant.Primary,
                            fullWidth = true, isLoading = actions.busy == "attach",
                            enabled = containerKey.isNotEmpty(),
                        )
                    }
                }
            }
        }
    }
}
