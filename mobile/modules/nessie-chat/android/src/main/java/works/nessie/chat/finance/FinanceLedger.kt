package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*
import java.time.LocalDate

internal const val LEDGER = "/finance/live/general-ledger"
internal fun PageSession.ledger(key: String, vararg args: Pair<String, Any?>) = finance("ledger." + key, *args)
internal fun ledgerName(row: JSONObject) = row.text("code") + " · " + row.text("name")
internal fun ledgerError(error: Exception) = when ((error as? PageFailure)?.detail?.text("code")) {
    "FINANCE_GL_INVALID" -> "invalid"
    "FINANCE_GL_CONFLICT" -> "conflict"
    "FINANCE_GL_CLOSED" -> "closed"
    "FINANCE_GL_UNBALANCED" -> "unbalanced"
    "FINANCE_GL_UNMAPPED" -> "unmapped"
    "FINANCE_GL_NOT_FOUND" -> "missing"
    else -> if (error is PageFailure && error.code in listOf("HTTP_403", "HTTP_401")) "denied" else "unavailable"
}

internal class LedgerScope(
    val session: PageSession, val data: JSONObject, val current: () -> Boolean, val actions: PageActions,
) {
    val params = session.uri.queryParameterNames.associateWith { session.uri.getQueryParameter(it).orEmpty() }
    val book = data.obj("book")
    val accounts = data.rows("accounts")
    val today = data.text("today")
    val write = data.getBoolean("canWrite")
    val canPost = write && accounts.size >= 2
    val settings = session.uri.path == "/admin/finance"
    fun open(area: String, fields: Map<String, String> = emptyMap()) {
        if (!current()) return
        val path = if (area.startsWith("/admin/")) area else LEDGER + area
        val query = (fields + params.filterKeys { it == "entityId" }).filterValues { it.isNotEmpty() }
        session.open(if (query.isEmpty()) path else clientsQuery(path, query))
    }
    fun settingsLink(add: Boolean = false) =
        open("/admin/finance", mapOf("section" to "ledger", "add" to if (add) "account" else ""))
    fun journal(id: String, fields: Map<String, String> = emptyMap()) {
        if (financeId(id)) open("/journals/" + id, fields)
    }
}

private suspend fun PageSession.ledgerWorkspace(): JSONObject {
    val data = financeRead("general-ledger")
    LocalDate.parse(data.getString("today"))
    require(data.get("canWrite") is Boolean && data.get("canClose") is Boolean)
    if (data.get("book") != JSONObject.NULL) {
        val book = data.getJSONObject("book")
        require(financeId(book.id) && book.text("currency") in recordFinanceScales &&
            ledgerSequence.matches(book.text("throughSequence")))
        LocalDate.parse(book.getString("opensOn"))
        if (!book.isNull("closedThrough")) LocalDate.parse(book.getString("closedThrough"))
    }
    val accounts = data.getJSONArray("accounts").rows()
    require(accounts.size == data.getJSONArray("accounts").length() && accounts.all { financeId(it.id) } &&
        accounts.map { it.id }.distinct().size == accounts.size)
    return data
}

@Composable
internal fun FinanceLedger(session: PageSession) {
    val actions = rememberActions()
    val path = session.uri.path
    FinanceScreen(session, session.ledger("title"), actions) {
        FinanceRead(session, actions, { session.ledgerWorkspace() }) { data, current ->
            val scope = LedgerScope(session, data, current, actions)
            if (scope.settings) FinanceSettingsTabs(session, "ledger", current)
            if (path == LEDGER) LedgerProposals(scope)
            if (data.isNull("book")) {
                NessiePageMargin { NessieNotice(session.ledger("setupHelp")) }
                when {
                    !scope.write -> LedgerDenied(scope)
                    scope.settings -> LedgerSetup(scope, true)
                    else -> NessieSection {
                        NessieListRow(session.finance("bankSettings.settings"), accessory = NessieRowAccessory.Chevron,
                            onClick = { scope.settingsLink() })
                    }
                }
            } else key(scope.book.id) { ActiveLedger(scope) }
        }
    }
}

@Composable
private fun ActiveLedger(scope: LedgerScope) {
    val session = scope.session
    val path = requireNotNull(session.uri.path)
    val area = path.substringAfterLast("/")
    val tabs = listOf("accounts", "history", "sources", "close")
    when {
        scope.settings || path.endsWith("/accounts/new") -> {
            NessieSection {
                NessieValueRow(session.ledger("currency"), scope.book.text("currency"))
                NessieValueRow(session.ledger("opensOn"), financeDay(scope.book.text("opensOn"), session.copy.locale))
            }
            if (scope.write) {
                if (!scope.settings || scope.params["add"] == "account") LedgerSetup(scope, false)
                else AddAccount(scope)
            }
        }
        path.endsWith("/journals/new") -> {
            if (scope.canPost) LedgerJournalForm(scope, scope.current) else LedgerDenied(scope)
        }
        path.startsWith("$LEDGER/journals/") -> LedgerJournal(scope, area)
        else -> {
            val leave = financeLeave()
            NessieTabStrip(area.takeIf { it in tabs } ?: "accounts",
                { leave { scope.open(if (it == "accounts") "" else "/" + it) } },
                tabs.map { NessieTab(it, session.ledger(it)) })
            when (area) {
                "history" -> LedgerHistory(scope)
                "sources" -> LedgerSources(scope)
                "close" -> LedgerClose(scope)
                else -> {
                    if (scope.write) AddAccount(scope)
                    if (scope.accounts.isEmpty()) NessiePageMargin { NessieNotice(session.ledger("noAccounts")) }
                    else NessieSection {
                        for (row in scope.accounts) NessieListRow(ledgerName(row), subtitle = session.ledger(row.text("kind")),
                            accessory = NessieRowAccessory.Chevron, onClick = {
                                scope.open("/history", mapOf("accountId" to row.id))
                            })
                    }
                }
            }
        }
    }
}

@Composable
private fun AddAccount(scope: LedgerScope) {
    NessiePageMargin {
        NessieButton(scope.session.ledger("addAccount"), { scope.settingsLink(true) }, fullWidth = true)
    }
}

@Composable
internal fun LedgerDenied(scope: LedgerScope) {
    NessiePageMargin { NessieNotice(scope.session.ledger("errors.denied")) }
    NessieSection {
        NessieListRow(scope.session.finance("bankSettings.tabs.access"), accessory = NessieRowAccessory.Chevron,
            onClick = { scope.open("/admin/finance", mapOf("section" to "access")) })
    }
}

internal fun PageSession.settingsAddress(section: String, employer: String = ""): String {
    val params = mapOf("section" to if (section == "banks") "" else section,
        "entityId" to uri.getQueryParameter("entityId").orEmpty(), "employer" to employer).filterValues { it.isNotEmpty() }
    return if (params.isEmpty()) "/admin/finance" else clientsQuery("/admin/finance", params)
}

@Composable
internal fun FinanceSettingsTabs(session: PageSession, section: String, current: () -> Boolean) {
    val tabs = listOf("entities", "banks", "reporting", "labels", "issuer", "ledger", "access", "employers", "payroll")
    val leave = financeLeave()
    NessieTabStrip(section, {
        leave { if (current()) session.open(session.settingsAddress(it)) }
    }, tabs.map { NessieTab(it, session.finance("bankSettings.tabs." + it)) })
}
