package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.*

/** What an access rule covers, in words, and which actions each kind of thing has. */
private class AdvancedPolicy(private val session: AdminSession) {
    fun resource(id: String): String =
        if (id in RESOURCES) session.adminText("operations.policy.resource." + id) else id

    fun action(id: String): String =
        if (id in ORDINARY || FINANCE.values.any { id in it }) session.adminText("operations.policy.action." + id)
        else id

    fun role(id: String): String = session.adminText("operations.policy.role." + if (id == "*") "all" else id)

    fun who(rule: JSONObject): String = rule.rows("bindings").joinToString(", ") { binding ->
        val id = binding.text("actorId")
        when {
            binding.text("actorType") != "role" -> binding.text("actorType") + " " + id
            id in ROLES -> session.adminText("operations.policy.rolePhrase." + if (id == "*") "all" else id)
            else -> id
        }
    }.ifEmpty { session.adminText("operations.policy.nobody") }

    fun detail(rule: JSONObject): String {
        val scope = rule.text("scope")
        val named = if (scope == "organization") session.adminText("operations.policy.wholeOrganisation")
            else session.adminText(
                "operations.policy.scopeNamed", "scope" to scope, "id" to rule.text("scopeId").take(8),
            )
        return session.adminText(
            "operations.policy.ruleApplies", "roles" to who(rule), "scope" to named,
            "priority" to AdvancedCopy(session).number(rule.advancedCount("priority")),
        )
    }

    fun consequence(rule: JSONObject): String {
        val words = session.adminText(
            "operations.policy.ruleDeleteBody", "resource" to resource(rule.text("resourceType")),
            "action" to action(rule.text("action")), "roles" to who(rule),
        )
        return if (rule.text("defaultRule") != "restored") words
            else words + " " + session.adminText("operations.policy.protectedDeleteBody")
    }

    fun hint(resource: String): String? = when (resource) {
        "finance_draft" -> session.adminText("operations.policy.financeDraftScope")
        "finance_books" -> session.adminText("operations.policy.financeBooksScope")
        "finance_cash" -> session.adminText("operations.policy.financeCashReceiptScope")
        "finance_cash_recovery" -> session.adminText("operations.policy.financeCashRecoveryScope")
        else -> if (ofTeam(resource)) session.adminText("operations.policy.financeNativeScope") else null
    }

    companion object {
        const val PATH = "/api/v1/workflows/policy/rules"
        val ROLES = listOf("*", "owner", "admin", "member", "viewer")
        val RESOURCES = listOf(
            "agent", "channel", "project", "tool", "session", "task", "finance_draft", "finance_books",
            "finance_issuer", "finance_invoice", "finance_credit", "finance_settlement", "finance_forecast",
            "finance_cash", "finance_cash_recovery", "finance_payroll_people", "finance_payroll_run",
            "finance_payroll_setup", "admin",
        )
        private val ORDINARY = listOf("view", "invoke", "create", "edit", "bind", "admin", "approve")
        /** Finance rules belong to the selected team; every other rule covers the organisation. */
        private val FINANCE = mapOf(
            "finance_draft" to listOf("view", "create", "edit", "revoke", "admin"),
            "finance_books" to listOf("view", "admin"),
            "finance_issuer" to listOf("view", "admin"),
            "finance_invoice" to listOf("view", "create", "assign", "edit"),
            "finance_credit" to listOf("view", "create"),
            "finance_settlement" to listOf("view", "create", "link", "revoke"),
            "finance_forecast" to listOf("view", "create"),
            "finance_cash" to listOf("view", "create", "edit", "link", "revoke", "bind"),
            "finance_cash_recovery" to listOf("view"),
            "finance_payroll_people" to listOf("view", "create", "edit"),
            "finance_payroll_run" to listOf("view", "create", "edit", "approve", "export"),
            "finance_payroll_setup" to listOf("view", "admin", "bind"),
        )

        fun actions(resource: String): List<String> = FINANCE[resource] ?: ORDINARY
        fun ofTeam(resource: String): Boolean = resource in FINANCE
    }
}

/** The rules on who may do what. The ones every organisation needs cannot be deleted. */
@Composable
internal fun AdvancedAccessRulesScreen(session: AdminSession) {
    val actions = rememberAdvancedActions(session)
    val policy = remember(session) { AdvancedPolicy(session) }
    var creating by remember { mutableStateOf(false) }
    var doomed by remember { mutableStateOf<JSONObject?>(null) }
    AdminScreen(
        session.page, session.adminText("operations.rootPages.accessRulesTitle"), onRefresh = { actions.refresh() },
    ) {
        AdvancedText(session.adminText("operations.policy.defaultRulesDescription"))
        AdvancedButton(
            session.adminText("operations.policy.createTitle"), variant = NessieButtonVariant.Primary,
        ) { creating = true }
        AdvancedOutcome(actions)
        AdvancedServerPages(
            session, AdvancedPolicy.PATH, emptyList(), actions.version,
            session.adminText("operations.rootPages.accessRulesLoadFailed"),
        ) { rules ->
            if (rules.isEmpty()) NessieEmptyState(session.adminText("operations.rootPages.noAccessRules"))
            else NessieSection(title = session.adminText("operations.policy.rules")) {
                rules.forEach { rule -> key(rule.id) { RuleRow(session, policy, rule) { doomed = rule } } }
            }
        }
        NessieSheet(
            session.adminText("operations.policy.createTitle"), creating, { creating = false },
            size = NessieSheetSize.Large,
        ) {
            RuleForm(session, policy) {
                creating = false
                actions.refresh()
            }
        }
    }
    NessieConfirm(
        isPresented = doomed != null, title = session.adminText("operations.rootPages.deleteAccessRuleTitle"),
        confirmTitle = session.adminText("operations.policy.deleteRule"),
        cancelTitle = session.adminText("common.cancel"),
        onConfirm = {
            val rule = doomed?.id.orEmpty()
            doomed = null
            actions.run("delete", session.adminText("operations.policy.deleteFailed")) {
                session.delete(AdvancedPolicy.PATH + "/" + segment(rule))
                actions.refresh()
            }
        },
        onDismiss = { doomed = null }, message = doomed?.let { policy.consequence(it) }.orEmpty(), destructive = true,
    )
}

@Composable
private fun RuleRow(session: AdminSession, policy: AdvancedPolicy, rule: JSONObject, delete: () -> Unit) {
    val kept = rule.text("defaultRule")
    val allowed = rule.text("effect") == "allow"
    val removable = kept != "protected"
    NessieListRow(
        policy.resource(rule.text("resourceType")) + " · " + policy.action(rule.text("action")),
        subtitle = listOf(
            policy.detail(rule), if (removable) "" else session.adminText("operations.policy.cannotDelete"),
        ).filter { it.isNotEmpty() }.joinToString("\n"),
        meta = if (kept.isEmpty()) null else session.adminText("operations.policy.default"),
        accessory = if (allowed) NessieRowAccessory.Pill(
            session.adminText("operations.policy.allow"), NessieTone.Success,
        ) else NessieRowAccessory.Pill(session.adminText("operations.policy.deny"), NessieTone.Danger),
        subtitleLines = 5, onClick = if (removable) delete else null,
    )
}

@Composable
private fun RuleForm(session: AdminSession, policy: AdvancedPolicy, saved: () -> Unit) {
    val actions = rememberAdvancedActions(session)
    var resource by remember { mutableStateOf("agent") }
    var action by remember { mutableStateOf("view") }
    var effect by remember { mutableStateOf("allow") }
    var role by remember { mutableStateOf("*") }
    AdvancedChoice(
        session.adminText("operations.policy.resourceType"), resource, {
            resource = it
            if (action !in AdvancedPolicy.actions(it)) action = "view"
        },
        AdvancedPolicy.RESOURCES.map { NessieOption(it, policy.resource(it)) },
    )
    policy.hint(resource)?.let { AdvancedNotice(it) }
    AdvancedChoice(
        session.adminText("operations.policy.actionLabel"), action, { action = it },
        AdvancedPolicy.actions(resource).map { NessieOption(it, policy.action(it)) },
    )
    AdvancedChoice(
        session.adminText("operations.policy.effect"), effect, { effect = it },
        listOf(
            NessieOption("allow", session.adminText("operations.policy.allow")),
            NessieOption("deny", session.adminText("operations.policy.deny")),
        ),
    )
    AdvancedChoice(
        session.adminText("operations.policy.roleLabel"), role, { role = it },
        AdvancedPolicy.ROLES.map { NessieOption(it, policy.role(it)) },
    )
    AdvancedOutcome(actions)
    AdvancedButton(
        session.adminText("operations.policy.create"), variant = NessieButtonVariant.Primary,
        loading = actions.busy != null,
    ) {
        val team = AdvancedPolicy.ofTeam(resource)
        val scope = if (team) session.viewer.teamId else session.viewer.organizationId
        val body = JSONObject().put("resourceType", resource).put("action", action).put("effect", effect)
            .put("bindings", JSONArray().put(JSONObject().put("actorType", "role").put("actorId", role)))
            .put("scope", if (team) "team" else "organization").put("scopeId", scope).put("priority", 100)
        actions.run("create", session.adminText("operations.policy.createFailed")) {
            if (scope.isEmpty()) throw PageFailure("HTTP_403")
            session.post(AdvancedPolicy.PATH, body)
            saved()
        }
    }
}
