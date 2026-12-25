package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.*

private val payRoles = listOf("manager", "approver", "setup", "accountant")
private val bookRoles = listOf("reader", "bookkeeper")

private fun JSONArray.values(): List<String> = List(length()) { getString(it) }.also { require(it.distinct() == it) }
private fun JSONObject.options(field: String, choices: List<String>) =
    getJSONArray(field).values().also { require(choices.containsAll(it)) }

private data class RoleAssignment(val roles: List<String>, val departments: List<String>? = null) {
    fun json() = JSONObject().put("roles", JSONArray(roles)).put("departmentIds", departments?.let { JSONArray(it) } ?: JSONObject.NULL)
    fun cashRole() = roles.firstOrNull() ?: JSONObject.NULL
}

private fun JSONObject.assignment(payroll: Boolean): RoleAssignment {
    if (!payroll) {
        val role = get("role")
        require(role == JSONObject.NULL || (role is String && role in bookRoles))
        return RoleAssignment(listOfNotNull(role as? String))
    }
    val assignment = getJSONObject("assignment")
    val roles = assignment.options("roles", payRoles)
    val departments = if (assignment.get("departmentIds") == JSONObject.NULL) null else {
        require("approver" in roles)
        assignment.getJSONArray("departmentIds").values().also { require(it.size <= 1000 && it.all(::financeId)) }
    }
    return RoleAssignment(roles, departments)
}

private data class RoleMember(
    val id: String, val name: String, val canAssign: List<String>, val own: Boolean, val original: RoleAssignment,
)

private class AccessRoster(page: JSONObject, session: PageSession, payroll: Boolean) {
    val members: List<RoleMember>
    val departments: List<JSONObject>
    val visible: Boolean
    init {
        require(page.text("teamId") == session.route.team)
        val available = if (payroll) page.options("available", payRoles) else page.options("roles", bookRoles)
        visible = payroll || available.isNotEmpty()
        departments = if (payroll) {
            require(page.text("organizationId") == session.route.organization)
            page.getJSONArray("departments").rows().also { rows ->
                require(rows.all { financeId(it.id) } && rows.distinctBy { it.id }.size == rows.size)
            }
        } else emptyList()
        members = page.getJSONArray("members").rows().map { row ->
            val id = row.getString("userId")
            require(financeId(id))
            val own = payroll && row.has("selfAssignable")
            val allowed = if (own) row.options("selfAssignable", payRoles) else available
            val name = if (own) session.finance("payrollRoles.yourself") else row.text("displayName").ifEmpty { id }
            RoleMember(id, name, allowed, own, row.assignment(payroll))
        }
        require(members.distinctBy { it.id }.size == members.size)
    }
}

@Composable
internal fun FinanceAccess(session: PageSession) {
    val page = rememberActions()
    FinanceScreen(session, session.finance("access.title"), page) {
        FinanceSettingsTabs(session, "access") { session.active() }
        key(page.version) {
            AccessSection(session, false)
            AccessSection(session, true)
        }
    }
}

@Composable
private fun AccessSection(session: PageSession, payroll: Boolean) {
    val actions = rememberActions()
    val enabled = actions.busy == null
    val path = "$FINANCE_API/access" + if (payroll) "/payroll" else ""
    var selection by remember { mutableStateOf("") }
    var notice by remember { mutableStateOf("") }
    NessieSection(title = session.finance(if (payroll) "payrollRoles.title" else "access.title")) {
        if (!payroll) NessieNotice(session.finance("access.about"))
        FinanceRead(session, actions, { AccessRoster(session.get(path), session, payroll) }, failureKey = {
            if ((it as? PageFailure)?.code != "HTTP_403") "financeNativeSummary.state.unavailable"
            else if (payroll) "payrollRoles.help" else "cash.denied"
        }) { roster, current ->
            if (!roster.visible) return@FinanceRead
            val person = roster.members.find { it.id == selection }
            val label = session.finance("access.person")
            fun clear() {
                actions.clearError()
                notice = ""
            }
            NessieFormField(label) {
                NessieSelect(label, person?.id.orEmpty(), { clear(); selection = it },
                    listOf(NessieOption("", session.finance("access.choose"))) + roster.members.map { NessieOption(it.id, it.name) },
                    enabled = enabled)
            }
            if (person != null) key(person) {
                RoleEditor(session, person, payroll, roster.departments, enabled, ::clear) { draft ->
                    if (!current() || person.id != selection) return@RoleEditor
                    val body = JSONObject().put("teamId", session.route.team).put("userId", person.id)
                    if (payroll) body.put("organizationId", session.route.organization)
                        .put("previous", person.original.json()).put("assignment", draft.json())
                    else body.put("previous", person.original.cashRole()).put("role", draft.cashRole())
                    clear()
                    actions.submit(person.id, session.finance("access.failed")) {
                        try {
                            if (!current()) return@submit
                            session.exchange(path, "PUT", body)
                            if (current()) notice = "access.saved"
                        } finally {
                            if (session.active()) actions.refresh()
                        }
                    }
                }
            }
        }
        if (!enabled) NessieSpinner(label = session.finance("cash.loading"))
        if (notice.isNotEmpty()) NessieNotice(session.finance(notice))
        actions.error?.let { NessieErrorState(it, layout = NessieStateLayout.Inline) }
    }
}

@Composable
private fun RoleEditor(
    session: PageSession, member: RoleMember, payroll: Boolean, departments: List<JSONObject>, enabled: Boolean,
    changed: () -> Unit, save: (RoleAssignment) -> Unit,
) {
    var draft by remember { mutableStateOf(member.original) }
    FinanceUnsaved(draft != member.original)
    fun update(value: RoleAssignment) {
        changed()
        draft = value
    }
    if (payroll) {
        NessieNotice(session.finance("payrollSetup.sensitive"))
        fun reason(role: String) = when {
            role !in member.canAssign -> session.finance("payrollRoles.help")
            !enabled -> session.finance("cash.loading")
            else -> null
        }
        for (role in payRoles) {
            NessieSwitchRow(session.finance("payrollRoles.$role"), role in draft.roles, { checked ->
                val roles = if (checked) draft.roles + role else draft.roles - role
                val ids = when {
                    role != "approver" -> draft.departments
                    !checked -> null
                    member.own -> member.original.departments
                    else -> emptyList()
                }
                update(RoleAssignment(roles, ids))
            }, lockedReason = reason(role))
        }
        if ("approver" in draft.roles && !member.own) {
            val ids = draft.departments
            NessieNotice(session.finance("payrollSetup.departments"))
            NessieSwitchRow(session.finance("payrollRoles.all"), ids == null, {
                update(draft.copy(departments = if (it) null else emptyList()))
            }, lockedReason = reason("approver"))
            if (ids != null) for (row in departments) {
                NessieSwitchRow(row.text("name"), row.id in ids, {
                    update(draft.copy(departments = if (it) ids + row.id else ids - row.id))
                }, lockedReason = reason("approver"))
            }
        }
    } else {
        val label = session.finance("access.role")
        val roles = bookRoles.filter { it in member.canAssign || it in member.original.roles }
        NessieFormField(label) {
            NessieSelect(label, draft.roles.firstOrNull().orEmpty(), { update(RoleAssignment(if (it.isEmpty()) emptyList() else listOf(it))) },
                listOf(NessieOption("", session.finance("access.none"))) + roles.map { NessieOption(it, session.finance("access.$it")) },
                enabled = enabled && member.canAssign.containsAll(member.original.roles))
        }
        NessieNotice(session.finance("access.scope"))
    }
    NessieButton(session.finance("access.save"), { save(draft) }, variant = NessieButtonVariant.Primary,
        enabled = enabled && draft != member.original && (draft.departments?.size ?: 0) <= 1000)
}
