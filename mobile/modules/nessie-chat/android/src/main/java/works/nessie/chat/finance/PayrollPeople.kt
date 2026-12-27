package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

@Composable
internal fun PayrollPeople(scope: PayrollScope) {
    val path = scope.session.uri.path
    when (path) {
        "$PEOPLE_ROOT/new" -> if (scope.book.allows("employee")) AddPerson(scope) else NessieNotice(scope.label("denied"))
        PEOPLE_ROOT -> {
            if (scope.book.allows("employee")) NessieSection {
                var actions by remember { mutableStateOf(false) }
                NessieDisclosure(scope.session.finance("common.header.moreActions"), actions, { actions = it }) {
                    scope.Link("addPerson", "$PEOPLE_ROOT/new")
                    // An import writes to the default business only.
                    if (scope.session.defaultFinanceBooks()) scope.Link("importPeople", "$PEOPLE_ROOT/import")
                }
            }
            PayrollInbox(scope, null)
            Directory(scope)
        }
        else -> {
            val id = scope.session.uri.lastPathSegment?.lowercase()
            val person = scope.book.people.find { it.id == id }
            if (person == null) NessieEmptyState(scope.label("notFound")) else Detail(scope, person)
        }
    }
}

@Composable
private fun Directory(scope: PayrollScope) {
    var search by remember { mutableStateOf("") }
    val people = scope.book.people.filter { payName(it).contains(search.trim(), ignoreCase = true) }
    val multiple = people.map { it.text("employerId") }.distinct().size > 1
    NessieSection(title = scope.label("people")) {
        var showing by remember { mutableStateOf(false) }
        NessieDisclosure(scope.label("searchNumber"), showing, { showing = it }, detail = search.takeIf(String::isNotEmpty)) {
            scope.PayField("searchNumber", search, required = false) { search = it }
            if (search.isNotEmpty()) NessieButton(scope.session.finance("operations.audit.clearFilters"), { search = "" })
        }
        if (people.isEmpty()) NessieEmptyState(scope.label(if (search.isEmpty()) "noPeople" else "noMatches"))
        for (person in people) {
            val active = person.rows("terms").firstOrNull { !it.optBoolean("superseded") }
            val job = active?.text("jobTitle") ?: scope.label("needsDetails")
            val employer = scope.book.employers.find { it.id == person.text("employerId") }
            val company = if (multiple) employer?.text("legalName") else null
            NessieListRow(payName(person), subtitle = listOfNotNull(job, company).joinToString(" · "),
                accessory = NessieRowAccessory.Chevron, onClick = { scope.open(PEOPLE_ROOT + "/" + person.id) })
        }
    }
}

@Composable
private fun Detail(scope: PayrollScope, person: JSONObject) {
    val tab = scope.session.uri.getQueryParameter("tab") ?: "contract"
    val path = PEOPLE_ROOT + "/" + person.id
    NessieSection(title = payName(person)) { scope.Link("people", PEOPLE_ROOT) }
    PayrollInbox(scope, person.id)
    val leave = financeLeave()
    NessieTabStrip(tab, { if (it != tab && scope.ready) leave { scope.open("$path?tab=$it") } },
        listOf("contract", "tax").map { NessieTab(it, scope.label(it)) })
    if (tab == "tax") PayrollFacts(scope, person)
    else {
        key(person.text("payslipName")) { Identity(scope, person, false) }
        key(person.text("uoaSubject")) { Identity(scope, person, true) }
        PayrollTimeDoorway(scope, person.id)
        PayrollTerms(scope, person)
    }
}

@Composable
private fun AddPerson(scope: PayrollScope) {
    val rows = scope.book.employers
    var selected by remember { mutableStateOf("") }
    val employer = rows.singleOrNull()?.id ?: selected
    var number by remember { mutableStateOf("") }
    var name by remember { mutableStateOf("") }
    var member by remember { mutableStateOf("") }
    FinanceUnsaved(number.isNotEmpty() || name.isNotEmpty() || member.isNotEmpty())
    NessieSection(title = scope.label("addPerson")) {
        PayrollEmployer(scope, employer) { selected = it }
        if (rows.isNotEmpty()) {
            scope.PayField("payNumber", number) { number = it }
            scope.PayField("payslipName", name) { name = it }
            PayrollMember(scope, member) { member = it }
            NessieButton(scope.label("addPerson"), {
                val command = JSONObject().put("action", "employee").put("employerId", employer)
                    .put("employeeNumber", number.trim()).put("payslipName", name.trim())
                if (member.isNotEmpty()) command.put("uoaSubject", member)
                scope.save(command) { scope.open("$PEOPLE_ROOT/$it") }
            }, variant = NessieButtonVariant.Primary, enabled = scope.ready && rows.any { it.id == employer } &&
                validSetupText(number, 64) && validSetupText(name))
        }
        scope.Link("people", PEOPLE_ROOT)
    }
}

@Composable
private fun Identity(scope: PayrollScope, person: JSONObject, member: Boolean) {
    val field = if (member) "uoaSubject" else "payslipName"
    val action = if (member) "member" else "payslipName"
    val original = person.text(field)
    val title = scope.label(if (member) "linkedMember" else "payslipName")
    var editing by remember { mutableStateOf(false) }
    var input by remember { mutableStateOf("") }
    var reason by remember { mutableStateOf("") }
    val value = if (member) input else input.trim()
    FinanceUnsaved(editing && (input != original || reason.isNotEmpty()))
    NessieSection(title = title) {
        if (editing && scope.book.allows(action)) {
            if (member) PayrollMember(scope, input) { input = it }
            else scope.PayField("payslipName", input) { input = it }
            if (original.isNotEmpty()) scope.PayField("changeReason", reason) { reason = it }
            NessieNotice(scope.label(if (member) "memberSlipAccess" else "payslipNameHelp"))
            NessieButton(scope.label("saveDetails"), {
                val command = JSONObject().put("action", action).put("employeeId", person.id)
                    .put(if (member) "expectedSubject" else "expectedName", person.opt(field) ?: JSONObject.NULL)
                    .put(field, if (value.isEmpty()) JSONObject.NULL else value)
                if (original.isNotEmpty()) command.put("reason", reason.trim())
                scope.save(command) { editing = false }
            }, variant = NessieButtonVariant.Primary, enabled = scope.ready && value != original &&
                validSetupText(value, required = !member) && (original.isEmpty() || validSetupText(reason, 250)))
            NessieButton(scope.label("cancel"), { editing = false }, enabled = scope.ready)
        } else {
            if (member && original.isNotEmpty()) PayrollMember(scope, original, null)
            else NessieValueRow(title, original.ifEmpty { scope.label(if (member) "noLinkedMember" else "nameMissing") })
            if (scope.book.allows(action)) {
                NessieButton(scope.label(if (member) "changeMember" else "editPayslipName"), {
                    input = original
                    reason = ""
                    editing = true
                }, enabled = scope.ready)
            }
        }
    }
}

private fun rosterName(row: JSONObject) = row.text("displayName").ifEmpty { row.text("email") }

private suspend fun PayrollScope.roster(): List<JSONObject> {
    val people = mutableListOf<JSONObject>()
    val cursors = mutableSetOf<String>()
    var cursor = ""
    repeat(50) {
        val params = mapOf("status" to "ACTIVE", "limit" to "100", "cursor" to cursor).filterValues { it.isNotEmpty() }
        val response = session.page(clientsQuery("/api/v1/identity/team/members", params))
        check(current())
        people += response.getJSONObject("data").getJSONArray("items").rows().filter {
            it.text("uoaSub").isNotEmpty() && rosterName(it).isNotEmpty()
        }
        if (!response.obj("meta").optBoolean("hasMore")) return people
        cursor = response.obj("meta").text("nextCursor")
        check(cursor.isNotEmpty() && cursors.add(cursor))
    }
    error("incomplete roster")
}

@Composable
internal fun PayrollMember(scope: PayrollScope, value: String, change: ((String) -> Unit)?) {
    var search by remember { mutableStateOf("") }
    val actions = rememberActions()
    FinanceRead(scope.session, actions, { scope.roster() }, failureKey = { "financePayroll.membersUnavailable" }) { people, valid ->
        if (value.isNotEmpty()) {
            val selected = people.find { it.text("uoaSub") == value }
            NessieValueRow(scope.label("linkedMember"), selected?.let(::rosterName) ?: scope.label("unknown"))
        }
        if (change != null) {
            scope.PayField("findMember", search, required = false) { search = it }
            val options = people.filter { rosterName(it).contains(search, true) || it.text("email").contains(search, true) }
                .map { NessieOption(it.text("uoaSub"), rosterName(it)) }
            scope.PaySelect("member", value, listOf(NessieOption("", scope.label("noLinkedMember"))) + options, required = false) {
                if (valid() && scope.current()) { change(it); search = "" }
            }
            if (value.isNotEmpty()) NessieButton(scope.label("unlinkMember"), { change("") }, enabled = scope.ready)
        }
    }
}
