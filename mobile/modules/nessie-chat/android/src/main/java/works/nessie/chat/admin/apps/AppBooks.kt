package works.nessie.chat

import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalView
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.findViewTreeLifecycleOwner
import java.util.Date
import java.util.UUID
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import org.json.JSONObject
import works.nessie.ui.*

/** Which Xero account keeps the team's books. Setup is offered inside a team that is not a family. */
@Composable
internal fun AppBooksBlock(session: AdminSession, app: JSONObject) {
    if (session.viewer.teamId.isEmpty() || session.viewer.teamInterface == "family") return
    val connections = app.rows("connections")
    fun homonym(name: String) = connections.count { it.text("displayName") == name } > 1
    AppsStack {
        NessieSectionHeader(session.adminText("apps.books.title"))
        AppsProse(session.adminText("apps.books.explanation"))
        AppsProse(session.adminText("apps.books.nativeIndependent"))
        if (connections.isEmpty()) {
            NessiePageMargin { NessieNotice(session.adminText("apps.books.connectFirst")) }
            if (app.appsBool("availableForNewConnections") != false) {
                AppsAction(session.adminText("apps.app.connect")) { session.open(AppsCard.path(app, "connect")) }
            }
        } else {
            var choice by remember(session.viewer.teamId, session.route.path) {
                mutableStateOf(AppBooksChoice(connections.first().id, session.query))
            }
            val connection = choice.connection(connections)
            val title = session.adminText("apps.books.connection")
            NessiePageMargin {
                NessieFormField(title, error = if (connection == null) {
                    AppBooksCopy.message(session, "connectionMissing")
                } else null) {
                    NessieSelect(
                        if (connection == null) session.adminText("apps.app.unavailable") else title,
                        connection?.id, { choice = AppBooksChoice(it) },
                        connections.map {
                            val name = it.text("displayName")
                            NessieOption(it.id, if (homonym(name)) "$name · ${it.id}" else name)
                        },
                        hasError = connection == null,
                    )
                }
            }
            if (connection == null) {
                AppsAction(session.adminText("apps.books.openAccounts")) {
                    session.open(AppsCard.path(app, "accounts"))
                }
            } else key(connection.id) {
                AppBooksConnection(
                    session, app, connection.id, connection.text("displayName"),
                    disambiguate = homonym(connection.text("displayName")),
                    proposalId = choice.proposalId,
                )
            }
        }
    }
}

/** Keep the chosen account through refreshes. A manual choice leaves the linked request behind. */
internal class AppBooksChoice(firstId: String, query: Map<String, String> = emptyMap()) {
    private val connectionId = query["connection"] ?: firstId
    val proposalId = if ("connection" in query) query["proposal"] else null

    fun connection(rows: List<JSONObject>): JSONObject? = rows.firstOrNull { it.id == connectionId }
}

/** The words and places shared by the books setup and its requests. */
internal object AppBooksCopy {
    fun path(connectionId: String) = "/api/v1/finance/books/connections/${segment(connectionId)}"

    fun reason(code: String): String = when (code) {
        "FINANCE_BOOKS_POLICY_VIEW_DENIED" -> "viewDenied"
        "FINANCE_BOOKS_POLICY_ADMIN_DENIED" -> "adminDenied"
        "FINANCE_BOOKS_AUTHORITY_DENIED", "FINANCE_BOOKS_AUTHORITY_NOT_FOUND" -> "authorityDenied"
        "FINANCE_BOOKS_AUTHORITY_UNAVAILABLE" -> "authorityUnavailable"
        "FINANCE_BOOKS_CONNECTION_MISSING" -> "connectionMissing"
        "FINANCE_BOOKS_CONNECTION_INACTIVE" -> "connectionInactive"
        "FINANCE_BOOKS_PROVIDER_UNSUPPORTED" -> "providerUnsupported"
        "FINANCE_BOOKS_BOOKS_MISSING" -> "booksMissing"
        "FINANCE_BOOKS_CREDENTIAL_MISSING" -> "credentialMissing"
        "FINANCE_BOOKS_CREDENTIAL_REJECTED" -> "credentialRejected"
        "FINANCE_BOOKS_PROVIDER_DENIED" -> "providerDenied"
        "FINANCE_BOOKS_BOOKS_NOT_AUTHORIZED" -> "booksNotAuthorized"
        "FINANCE_BOOKS_SOURCE_UNPROVEN" -> "sourceUnproven"
        "FINANCE_BOOKS_BOOKS_CLAIMED" -> "booksClaimed"
        "FINANCE_BOOKS_PREPARATION_EXPIRED" -> "preparationExpired"
        "FINANCE_BOOKS_BINDING_CHANGED", "FINANCE_BOOKS_GENERATION_CONFLICT",
        "FINANCE_BOOKS_ALREADY_CONFIGURED", "FINANCE_BOOKS_PREPARATION_USED", "FINANCE_BOOKS_KEY_CONFLICT",
        -> "bindingChanged"
        else -> "unavailable"
    }

    fun message(session: AdminSession, reason: String) = session.adminText("apps.books.errors.${reason}")

    fun needsAccount(reason: String) = reason in listOf(
        "connectionMissing", "connectionInactive", "booksMissing", "credentialMissing", "credentialRejected",
        "providerDenied", "booksNotAuthorized",
    )

    fun active(setup: JSONObject) =
        !setup.isNull("binding") && setup.obj("binding").text("retiredAt").isEmpty()
}

/** The team, books and account a declaration is about, with their identifiers on request. */
@Composable
internal fun AppBooksSource(
    session: AdminSession, teamName: String, setup: JSONObject, connectionLabel: String, disambiguate: Boolean,
) {
    var identifiersOpen by remember { mutableStateOf(disambiguate) }
    val stored = setup.obj("connection").text("label")
    val fields = listOf(
        Triple(session.adminText("apps.books.team"), teamName, setup.text("teamId")),
        Triple(session.adminText("apps.books.xeroBooks"), setup.obj("books").text("name"), setup.obj("books").id),
        Triple(
            session.adminText("apps.books.connection"),
            if (stored == connectionLabel) connectionLabel else "$stored · $connectionLabel",
            setup.obj("connection").id,
        ),
    )
    NessieSection {
        fields.forEach { (label, value, id) ->
            NessieValueRow(label, value)
            if (identifiersOpen) NessieValueRow(label, id, isMonospaced = true)
        }
        NessieSwitchRow(session.adminText("apps.books.identifiers"), identifiersOpen, { identifiersOpen = it })
    }
}

/** One account's books: what is configured, and the steps that change it. */
@Composable
private fun AppBooksConnection(
    session: AdminSession, app: JSONObject, connectionId: String, connectionLabel: String,
    disambiguate: Boolean, proposalId: String?,
) {
    var setup by remember { mutableStateOf<JSONObject?>(null) }
    var reason by remember { mutableStateOf<String?>(null) }
    var turn by remember { mutableIntStateOf(0) }
    var preparation by remember { mutableStateOf<JSONObject?>(null) }
    var declaring by remember { mutableStateOf(false) }
    var retiring by remember { mutableStateOf(false) }
    var busy by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    val path = AppBooksCopy.path(connectionId)
    fun reload() {
        declaring = false
        retiring = false
        preparation = null
        setup = null
        turn++
    }
    fun perform(work: suspend () -> Unit) {
        if (busy) return
        busy = true
        scope.launch {
            try {
                work()
            } catch (error: CancellationException) {
                throw error
            } catch (error: Exception) {
                declaring = false
                retiring = false
                reason = AppBooksCopy.reason(error.appsCode)
            } finally {
                busy = false
            }
        }
    }
    LaunchedEffect(turn) {
        reason = null
        try {
            val next = session.get(path)
            val current = next.text("organizationId") == session.viewer.organizationId &&
                next.text("teamId") == session.viewer.teamId && next.obj("connection").id == connectionId
            if (current) setup = next else reason = "bindingChanged"
        } catch (error: CancellationException) {
            throw error
        } catch (error: Exception) {
            reason = AppBooksCopy.reason(error.appsCode)
        }
    }
    // A checked declaration does not outlive the person looking at it.
    val view = LocalView.current
    DisposableEffect(view) {
        val lifecycle = view.findViewTreeLifecycleOwner()?.lifecycle
        val observer = LifecycleEventObserver { _, event -> if (event == Lifecycle.Event.ON_STOP) reload() }
        lifecycle?.addObserver(observer)
        onDispose { lifecycle?.removeObserver(observer) }
    }
    AppsStack {
        val refused = reason
        val current = setup
        if (refused != null) {
            NessiePageMargin { NessieNotice(AppBooksCopy.message(session, refused), tone = NessieTone.Danger) }
            if (refused == "viewDenied" || refused == "adminDenied") AppBooksAccessRules(session)
            if (AppBooksCopy.needsAccount(refused)) {
                AppsAction(session.adminText("apps.books.openAccounts")) {
                    session.open(AppsCard.path(app, "accounts"))
                }
            }
            AppsAction(session.adminText("apps.books.checkAgain"), onClick = ::reload)
        } else if (current != null) {
            AppBooksSource(session, session.viewer.teamName, current, connectionLabel, disambiguate)
            val active = AppBooksCopy.active(current)
            NessiePageMargin {
                NessieNotice(
                    when {
                        active -> session.adminText("apps.books.configured")
                        current.isNull("binding") -> session.adminText("apps.books.notConfigured")
                        else -> session.adminText("apps.books.retired")
                    },
                )
            }
            AppsProse(session.adminText("apps.books.noFinancialReads"))
            if (!current.optBoolean("canAdmin")) {
                NessiePageMargin {
                    NessieNotice(session.adminText("apps.books.errors.adminDenied"), tone = NessieTone.Warning)
                }
                AppBooksAccessRules(session)
            } else {
                if (active) {
                    AppsAction(session.adminText("apps.books.retire"), destructive = true, disabled = busy) {
                        retiring = true
                    }
                } else {
                    AppsAction(
                        session.adminText("apps.books.review"), variant = NessieButtonVariant.Primary,
                        loading = busy,
                    ) {
                        perform {
                            preparation = session.post("$path/prepare")
                            declaring = true
                        }
                    }
                }
                AppBooksRequests(session, connectionId, connectionLabel, disambiguate, current, proposalId, ::reload)
            }
        } else {
            NessieSpinner(label = session.adminText("apps.books.checking"))
        }
    }
    NessieSheet(
        session.adminText("apps.books.review"), declaring && preparation != null, { declaring = false },
        size = NessieSheetSize.Large,
    ) {
        val prepared = preparation
        if (prepared != null) {
            AppBooksDeclaration(
                session, session.viewer.teamName, prepared, connectionLabel, disambiguate, busy,
                onCancel = { declaring = false },
                onSave = {
                    val generation = prepared.obj("setup").obj("binding").appsText("generationId")
                    val body = appsBody(
                        "contractVersion" to 1, "key" to UUID.randomUUID().toString(),
                        "preparationId" to prepared.text("preparationId"),
                        "expectedGenerationId" to generation, "exclusiveSalesOwnership" to true,
                    )
                    perform {
                        session.put(path, body)
                        reload()
                    }
                },
            )
        }
    }
    NessieSheet(
        session.adminText("apps.books.retireTitle"), retiring && setup != null, { retiring = false },
        size = NessieSheetSize.Large,
    ) {
        val current = setup
        if (current != null) {
            AppBooksRetire(
                session, session.viewer.teamName, current, connectionLabel, disambiguate, busy,
                onCancel = { retiring = false },
                onRetire = {
                    val body = appsBody(
                        "contractVersion" to 1, "generationId" to current.obj("binding").text("generationId"),
                    )
                    perform {
                        session.post("$path/retire", body)
                        reload()
                    }
                },
            )
        }
    }
}

@Composable
private fun AppBooksAccessRules(session: AdminSession) {
    AppsAction(session.adminText("apps.books.accessRules")) { session.open("/admin/advanced/access-rules") }
}

/** The exclusive-ownership declaration: ticked, then confirmed once more. */
@Composable
internal fun AppBooksDeclaration(
    session: AdminSession, teamName: String, preparation: JSONObject, connectionLabel: String,
    disambiguate: Boolean, busy: Boolean, onCancel: () -> Unit, onSave: () -> Unit,
) {
    var checked by remember { mutableStateOf(false) }
    var confirming by remember { mutableStateOf(false) }
    var expired by remember { mutableStateOf(false) }
    if (confirming) NessieSectionHeader(session.adminText("apps.books.confirmTitle"))
    AppBooksSource(session, teamName, preparation.obj("setup"), connectionLabel, disambiguate)
    if (expired) {
        NessiePageMargin {
            NessieNotice(session.adminText("apps.books.errors.preparationExpired"), tone = NessieTone.Warning)
        }
        AppsAction(session.adminText("apps.books.checkAgain"), onClick = onCancel)
        return
    }
    AppsProse(session.adminText("apps.books.exclusive"))
    if (confirming) {
        NessiePageMargin {
            NessieNotice(session.adminText("apps.books.declaration"), tone = NessieTone.Warning)
        }
    } else {
        NessieSection {
            NessieChoiceRow(
                session.adminText("apps.books.declaration"), checked, { checked = !checked },
                kind = NessieChoiceKind.Multiple,
            )
        }
    }
    AppsAction(
        if (confirming) session.adminText("apps.books.confirmOwnership") else session.adminText("apps.books.save"),
        variant = NessieButtonVariant.Primary, disabled = !checked || busy, loading = busy,
    ) {
        val expiry = parseTime(preparation.text("expiresAt"))
        if (expiry != null && !expiry.after(Date())) {
            expired = true
        } else if (confirming) {
            onSave()
        } else {
            confirming = true
        }
    }
    AppsAction(session.adminText("apps.books.cancel"), disabled = busy) {
        if (confirming) confirming = false else onCancel()
    }
}

/** Retiring the books map, with what it is retiring in front of the person. */
@Composable
internal fun AppBooksRetire(
    session: AdminSession, teamName: String, setup: JSONObject, connectionLabel: String, disambiguate: Boolean,
    busy: Boolean, onCancel: () -> Unit, onRetire: () -> Unit,
) {
    AppBooksSource(session, teamName, setup, connectionLabel, disambiguate)
    NessiePageMargin {
        NessieNotice(
            session.adminText(
                "apps.books.retireBody", "books" to setup.obj("books").text("name"), "team" to teamName,
            ),
            tone = NessieTone.Warning,
        )
    }
    AppsAction(
        session.adminText("apps.books.retire"), destructive = true, disabled = busy, loading = busy,
        onClick = onRetire,
    )
    AppsAction(session.adminText("apps.books.cancel"), disabled = busy, onClick = onCancel)
}
