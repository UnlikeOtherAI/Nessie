package works.nessie.chat

import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import org.json.JSONObject
import works.nessie.ui.*

internal const val STAFF_ROOT = "/finance/live/payroll"
internal const val PEOPLE_ROOT = "$STAFF_ROOT/people"

internal fun payrollFailure(error: Exception): String {
    val failure = error as? PageFailure
    return when (failure?.detail?.text("code")) {
        "FINANCE_PAYROLL_EXCLUSION_HAS_TIME" -> "exclusionHasTime"
        "FINANCE_PAYROLL_INCOMPLETE" -> "incomplete"
        "FINANCE_PAYROLL_MEMBER_LINKED" -> "memberAlreadyLinked"
        else -> when (failure?.code) {
            "HTTP_401", "HTTP_403" -> "denied"
            "HTTP_409" -> "changed"
            "HTTP_404" -> "notFound"
            "HTTP_400", "HTTP_422" -> "invalid"
            else -> "unconfirmed"
        }
    }
}

internal fun payName(row: JSONObject) = listOf(row.text("payslipName"), row.text("employeeNumber"))
    .filter(String::isNotEmpty).joinToString(" · ")

internal class PayrollBook(val session: PageSession, val access: JSONObject, val home: JSONObject, val detail: JSONObject) {
    val people = home.rows("employees")
    val employers = home.rows("employers")
    val visible = home.has("allowedCommands")
    fun allows(command: String) = listOf(access, home).all { command in it.cardStrings("allowedCommands") }
}

private suspend fun PageSession.payrollBook(people: Boolean): PayrollBook = coroutineScope {
    val denied = PayrollBook(this@payrollBook, JSONObject(), JSONObject(), JSONObject())
    val permission = if (people) "peopleVisible" else "runsVisible"
    try {
        val accessTask = async { financeRead("payroll/access") }
        val homeTask = async {
            try { Result.success(financeRead("payroll")) }
            catch (cancelled: CancellationException) { throw cancelled }
            catch (error: Exception) { Result.failure(error) }
        }
        val detailTask = async {
            try { Result.success(payrollDetail()) }
            catch (cancelled: CancellationException) { throw cancelled }
            catch (error: Exception) { Result.failure(error) }
        }
        val access = accessTask.await()
        if (!access.getBoolean(permission)) {
            homeTask.cancel()
            detailTask.cancel()
            return@coroutineScope denied
        }
        val home = homeTask.await().getOrThrow()
        if (!home.getBoolean(permission)) {
            detailTask.cancel()
            return@coroutineScope denied
        }
        require(home.text("filing") == "unsupported" && home.text("payment") in listOf("unsupported", "recorded"))
        home.getJSONArray("allowedCommands")
        home.getJSONArray("actions")
        for (name in listOf("employers", "employees", "periods")) {
            val rows = home.getJSONArray(name).rows()
            require(rows.map { it.id }.distinct().size == home.getJSONArray(name).length() && rows.all { financeId(it.id) })
        }
        for (person in home.rows("employees")) {
            require(person.text("employeeNumber").isNotEmpty() && person.getJSONArray("terms").rows().all { financeId(it.id) })
        }
        require(home.rows("periods").all(::validPayPeriod))
        PayrollBook(this@payrollBook, access, home, detailTask.await().getOrThrow())
    } catch (failure: PageFailure) {
        if (failure.code == "HTTP_403") denied else throw failure
    }
}

internal class PayrollScope(
    val book: PayrollBook, val current: () -> Boolean, val actions: PageActions, private val operation: FinanceOperation,
    private val saved: () -> Unit,
) {
    val session = book.session
    val home = book.home
    val ready get() = actions.busy == null
    fun label(key: String) = session.payroll(key)
    fun refresh() = actions.refresh()
    fun open(address: String) { if (current()) session.open(address) }

    @Composable
    fun Link(key: String, address: String) {
        val leave = financeLeave()
        NessieListRow(label(key), accessory = NessieRowAccessory.Chevron,
            onClick = { leave { if (ready) open(address) } })
    }

    fun save(command: JSONObject, valid: () -> Boolean = { true }, done: (String) -> Unit = {}) =
        saveAll(listOf(command), valid, done)

    fun saveAll(commands: List<JSONObject>, valid: () -> Boolean, done: (String) -> Unit = {}) {
        if (!current() || !valid() || !ready || commands.isEmpty() || !commands.all { book.allows(it.text("action")) }) return
        actions.submitRecovering("payroll", {
            val code = payrollFailure(it)
            if (current() && (commands.size > 1 || code in listOf("changed", "notFound", "denied"))) refresh()
            label(code)
        }) {
            var result = ""
            for (command in commands) {
                result = operation.submit(session, "payroll/commands", command, { current() && valid() }) { financeId(it.id) }.id
            }
            if (current()) {
                saved()
                if (valid()) done(result)
                refresh()
            }
        }
    }
}

@Composable
internal fun StaffPayroll(session: PageSession) {
    val context = LocalContext.current
    val operation = remember { FinanceOperation(context, session.route) }
    val actions = rememberActions()
    val people = session.uri.path.orEmpty().startsWith(PEOPLE_ROOT)
    var saved by remember { mutableStateOf(false) }
    val title = session.payroll(when {
        people -> "people"
        session.uri.pathSegments.getOrNull(3) == "payslips" -> "payslip"
        else -> "payroll"
    })
    FinanceScreen(session, title, actions) {
        if (actions.busy != null) NessieSpinner(label = session.finance("cash.loading"))
        else if (saved && actions.error == null) NessieNotice(session.draftText("states.saved"), tone = NessieTone.Success)
        FinanceRead(session, actions, { session.payrollBook(people) }, failureKey = {
            if (payrollFailure(it) == "notFound") "financePayroll.notFound" else "financePayroll.unavailable"
        }) { book, current ->
            val scope = PayrollScope(book, current, actions, operation) { saved = true }
            if (!book.visible) NessieSection {
                NessieNotice(session.payroll(if (people) "deniedPeople" else "deniedRuns"))
                NessieListRow(session.finance("access.title"), accessory = NessieRowAccessory.Chevron,
                    onClick = { scope.open(session.settingsAddress("access")) })
                NessieButton(session.payroll("retry"), actions::refresh)
            } else PayrollDestination(scope)
        }
    }
}

@Composable
internal fun PayrollScope.PayField(name: String, value: String, required: Boolean = true, change: (String) -> Unit) {
    val label = label(name)
    NessieFormField(label, isRequired = required) { NessieTextField(value, change, label, enabled = ready) }
}

@Composable
internal fun PayrollScope.PaySelect(name: String, value: String, options: List<NessieOption<String>>,
    required: Boolean = true, change: (String) -> Unit) {
    val label = label(name)
    NessieFormField(label, isRequired = required) { NessieSelect(label, value, change, options, enabled = ready) }
}

@Composable
internal fun PayrollEmployer(scope: PayrollScope, selected: String, change: (String) -> Unit) {
    val rows = scope.book.employers
    when (rows.size) {
        0 -> {
            NessieNotice(scope.label("employerHelp"))
            scope.Link("employerRequired", scope.session.settingsAddress("employers"))
        }
        1 -> NessieValueRow(scope.label("employer"), rows.first().text("legalName"))
        else -> {
            val options = listOf(NessieOption("", scope.label("choose"))) + rows.map { NessieOption(it.id, it.text("legalName")) }
            scope.PaySelect("employer", selected, options, change = change)
        }
    }
}
