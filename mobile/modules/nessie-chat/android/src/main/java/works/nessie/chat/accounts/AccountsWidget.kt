package works.nessie.chat

import android.net.Uri
import androidx.compose.runtime.*
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.*

/** The page's one writer, as the web's: changes go in turn, each carrying the revision the last answer gave. */
internal class AccountsWidgetEditor(
    private val session: PageSession, private val path: String, private val scope: CoroutineScope,
) {
    private var record by mutableStateOf<JSONObject?>(null)
    private var pending by mutableStateOf(emptyList<AccountsWidgetChange>())
    val widget: JSONObject? by derivedStateOf { record?.let { accountsWidgetDraft(it, pending) } }
    var failed by mutableStateOf(false)
        private set
    var conflict by mutableStateOf(false)
        private set
    var error by mutableStateOf<String?>(null)
    private val turn = Mutex()

    suspend fun read(): Unit = turn.withLock<Unit> {
        try {
            val fresh = withContext(PageReadMode(forceNetwork = true)) { session.get(path) }
            // Another person's change, or a refetch, arrives with a newer revision.
            if (fresh.optInt("revision") >= (record?.optInt("revision") ?: 0)) record = fresh
            failed = false
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (refused: Exception) {
            if (refused is PageFailure && refused.accessLost) record = null
            failed = true
        }
    }

    fun save(field: String, value: Any, then: () -> Unit = {}) {
        val change = AccountsWidgetChange(field, value)
        pending = pending + change
        scope.launch {
            turn.withLock<Unit> {
                // Dropped with the change before it, which the server refused.
                if (change !in pending) return@withLock
                val held = record ?: return@withLock
                try {
                    record = session.exchange(path, "PATCH", clientMarketingBody(
                        field to accountsWidgetWire(change), "revision" to held.getInt("revision"))).obj("data")
                    pending = pending - change
                    conflict = false
                    error = null
                    then()
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (refused: Exception) {
                    // As the web's draft: what was not written goes back to what is saved.
                    pending = emptyList()
                    val live = (refused as? PageFailure)?.details?.optJSONObject("widget")
                    if (refused.serverCode == "REVISION_STALE" && live != null) {
                        record = live
                        conflict = true
                        error = null
                    } else error = accountsRefusal(session, refused, fallback = "accounts.changeError")
                }
            }
        }
    }
}

/** What every step of the page needs: the widget as held, and the one way to change it. */
internal class AccountsWidgetContext(
    val session: PageSession, val endpoint: JSONObject, val widget: JSONObject,
    val refused: String?, val change: (String, Any) -> Unit,
) {
    val path = "$clientMarketingApi/website-chat/${segment(endpoint.id)}"
    fun label(key: String, vararg args: Pair<String, Any?>) = clientsAccountsCopy(session, key, *args)
    fun appearance(field: String, value: Any) = change("appearance", clientMarketingBody(field to value))
    fun intake(field: String, value: Any) = change("intake", clientMarketingBody(field to value))
    fun limits(field: String, value: Any) = change("limits", clientMarketingBody(field to value))

    /** The wire takes consent whole, so one field rides on the object held now. */
    fun consent(field: String, value: Any?) = intake("consent",
        JSONObject(widget.obj("intake").obj("consent").toString()).put(field, value ?: JSONObject.NULL))
}

/** The website chat page, step by step. [team] is who answers: the channel's people and agents. */
@Composable
internal fun ClientsAccountWidget(
    session: PageSession, endpoint: JSONObject, actions: PageActions,
    team: @Composable () -> Unit, services: @Composable () -> Unit,
) {
    fun label(key: String) = clientsAccountsCopy(session, key)
    val path = "$clientMarketingApi/website-chat/${segment(endpoint.id)}"
    val scope = rememberCoroutineScope()
    val editor = remember(path) { AccountsWidgetEditor(session, path, scope) }
    var tick by remember(path) { mutableStateOf(0) }
    // The web reads the widget again every minute.
    RefreshVisiblePage(session, actions.busy != null, 60_000) { tick++ }
    LaunchedEffect(path, actions.version, tick) { editor.read() }
    val agents = if (!endpoint.optBoolean("canManageAgents")) null else readPage("$path#agents", actions.version) {
        session.get("$clientsAccountsApi/${segment(endpoint.id)}/agents").rows("agents")
    }.value
    val widget = editor.widget
    if (widget == null) {
        if (editor.failed) NessieErrorState(label("web.page.error"), onRetry = actions::refresh)
        else NessieSpinner(label = session.copy("Loading…"))
        return
    }
    val refused = editor.error ?: "conflict".takeIf { editor.conflict }
    val context = AccountsWidgetContext(session, endpoint, widget, refused) { field, value ->
        editor.save(field, value) { if (field == "label") actions.refresh() }
    }
    AccountsWidgetStatus(context, agents)
    if (editor.conflict) AccountsWarning(label("web.page.conflict"))
    editor.error?.let { AccountsWarning(it, NessieTone.Danger) }
    AccountsWidgetPreviewSection(context)
    AccountsWidgetLook(context)
    ClientsAccountWidgetLanguages(context)
    AccountsWidgetIntake(context)
    AccountsWidgetAnswers(context, agents, actions)
    team()
    AccountsWidgetFolders(context, actions)
    services()
    AccountsWidgetLimits(context)
    AccountsWidgetInstall(context, actions)
}

/** What needs a person's attention wins over "all is well", and names the step that fixes it. */
/** The local preview, folded away until asked for. */
@Composable
private fun AccountsWidgetPreviewSection(context: AccountsWidgetContext) {
    var shown by remember { mutableStateOf(false) }
    NessieDisclosure(context.label("web.page.preview"), shown, { shown = it }) {
        WidgetPreview(context.session, context.widget.obj("appearance"), context.widget.obj("intake"))
    }
}

@Composable
private fun AccountsWidgetStatus(context: AccountsWidgetContext, agents: List<JSONObject>?) {
    val widget = context.widget
    val limits = widget.obj("limits")
    val domains = limits.accountStrings("allowedDomains")
    val domain = domains.firstOrNull()
    val live = !widget.obj("seen").isNull("lastSeenAt") && domain != null
    val refused = accountsWidgetHost(widget.obj("seen").obj("refused").text("origin"))
    val answering = agents?.any { it.text("mode") in listOf("auto", "draft") }
    val (key, tone) = when {
        limits.optBoolean("hiddenOnWebsites") -> "hidden" to NessieTone.Warning
        limits.optBoolean("autoRepliesPaused") -> "paused" to NessieTone.Warning
        domain != null && refused != null && refused !in domains -> "refused" to NessieTone.Warning
        // Known only to whoever may read the channel's agents; nobody else is told there is none.
        answering == false -> (if (live) "noAgentLive" else "noAgent") to NessieTone.Warning
        answering == true && widget.rows("answerSources").isEmpty() && live -> "noFolders" to NessieTone.Warning
        live -> "live" to NessieTone.Success
        else -> "notLive" to NessieTone.Neutral
    }
    AccountsWarning(context.label("web.page.status.$key", "domain" to domain.orEmpty()), tone)
}

/** The hostname of an origin, so one press adds exactly it. */
internal fun accountsWidgetHost(origin: String): String? =
    Uri.parse(origin).host?.lowercase()?.takeIf(String::isNotEmpty)

/** A hostname as Allowed websites stores it, or null when it is not one. */
internal fun accountsWidgetDomain(value: String): String? {
    val domain = value.trim().lowercase()
    val shape = Regex("^(\\*\\.)?([a-z0-9-]+\\.)+[a-z0-9-]+$|^localhost$")
    return domain.takeIf { it.length <= 253 && shape.matches(it) }
}

internal fun accountsWidgetArray(values: List<String>) = JSONArray(values)
