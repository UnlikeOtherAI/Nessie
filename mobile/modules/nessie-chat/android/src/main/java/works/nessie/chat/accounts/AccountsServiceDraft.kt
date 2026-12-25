package works.nessie.chat

import org.json.JSONArray
import org.json.JSONObject
import java.net.URI
import java.text.Normalizer

/** One detail the customer gives, as typed. */
internal data class AccountsServiceField(
    val key: Long,
    val name: String = "",
    val type: String = "text",
    val required: Boolean = true,
    val maxLength: String = "200",
    val options: String = "",
)

internal data class AccountsServiceIssue(
    val at: String, val code: String, val field: Long? = null, val value: String = "",
)

internal class AccountsServiceChecked(val payload: JSONObject?, val issues: List<AccountsServiceIssue>)

/** The approval a new service starts with: only the channel's manager may let it run without asking. */
internal fun startingApproval(effect: String, canAuto: Boolean) =
    if (canAuto && effect != "act") "automatic" else "ask"

/** The service form's working copy and the one way it becomes the writer's input, as the web's service-draft.ts. */
internal data class AccountsServiceDraft(
    val name: String = "",
    val procedure: String = "",
    val fields: List<AccountsServiceField> = listOf(AccountsServiceField(0)),
    val kind: String = "team_browser",
    val origins: String = "",
    val instance: String = "",
    val app: String = "",
    val connection: JSONObject = JSONObject(),
    val tools: List<String> = emptyList(),
    val account: String = "",
    val calendar: String = "primary",
    val operations: List<String> = listOf("freebusy"),
    val effect: String = "read",
    val identity: String = "sender",
    val approval: String = "ask",
    /** Until a person chooses, the approval follows what the service does. */
    val approvalChosen: Boolean = false,
    val daily: String = "5",
    val hourly: String = "20",
) {
    fun choose(next: String, canAuto: Boolean) =
        copy(effect = next, approval = if (approvalChosen) approval else startingApproval(next, canAuto))

    /** The writer's input, or every rule the draft breaks. */
    fun check(provider: String): AccountsServiceChecked {
        val issues = mutableListOf<AccountsServiceIssue>()
        fun issue(at: String, code: String, field: Long? = null, value: String = "") {
            issues.add(AccountsServiceIssue(at, code, field, value))
        }
        val title = name.trim()
        val steps = procedure.trim()
        if (title.isEmpty()) issue("name", "missing")
        else if (title.codePointCount(0, title.length) > 80) issue("name", "tooLong")
        if (steps.isEmpty()) issue("procedure", "missing") else if (steps.length > 4000) issue("procedure", "tooLong")
        // Limits the shared contract holds which the form draws no line for.
        var formRefused = fields.size > 20
        val seen = mutableSetOf<String>()
        val inputs = fields.map { field ->
            val label = field.name.trim()
            if (label.isEmpty()) issue("fields", "nameMissing", field.key)
            else if (!seen.add(folded(label))) issue("fields", "nameTwice", field.key)
            if (label.codePointCount(0, label.length) > 60) formRefused = true
            clientMarketingBody("name" to label, "type" to field.type, "required" to field.required).apply {
                if (field.type == "enum") {
                    val options = lines(field.options)
                    if (options.isEmpty()) issue("fields", "optionsMissing", field.key)
                    if (options.size > 20 || options.map(::folded).toSet().size != options.size ||
                        options.any { it.codePointCount(0, it.length) > 100 }) formRefused = true
                    put("options", JSONArray(options))
                }
                if (field.type == "text") {
                    val length = whole(field.maxLength, 1..200)
                    if (length == null) issue("fields", "maxLength", field.key)
                    put("maxLength", length ?: 1)
                }
            }
        }
        val capability = when (kind) {
            "connector" -> {
                if (instance.isEmpty()) issue("capability", "connectorMissing")
                else if (tools.isEmpty()) issue("capability", "toolsMissing")
                clientMarketingBody("kind" to kind, "instanceId" to instance, "toolNames" to JSONArray(tools))
            }
            "calendar" -> {
                if (account.isEmpty()) issue("capability", "calendarMissing")
                else if (operations.isEmpty()) issue("capability", "operationsMissing")
                clientMarketingBody("kind" to kind, "accountId" to account,
                    "calendarId" to calendar.trim().ifEmpty { "primary" }, "operations" to JSONArray(operations))
            }
            else -> {
                val typed = lines(origins)
                val exact = typed.map(::exactHttpsOrigin)
                val found = exact.filterNotNull()
                val bad = typed.indices.firstOrNull { exact[it] == null }
                if (typed.isEmpty()) issue("capability", "originsMissing")
                else if (bad != null) issue("capability", "originInvalid", value = typed[bad])
                else if (found.toSet().size != found.size) issue("capability", "originTwice")
                else if (found.size > 10) issue("capability", "originsTooMany")
                clientMarketingBody("kind" to "team_browser", "origins" to JSONArray(found))
            }
        }
        if (provider == "web" && identity == "sender") issue("identity", "webSender")
        val perDay = whole(daily, 1..20)
        val perHour = whole(hourly, 1..100)
        if (perDay == null || perHour == null) issue("limits", "range")
        if (issues.isEmpty() && formRefused) issue("form", "invalid")
        if (issues.isNotEmpty()) return AccountsServiceChecked(null, issues)
        return AccountsServiceChecked(clientMarketingBody(
            "name" to title, "procedure" to steps, "fields" to JSONArray(inputs), "capability" to capability,
            "effect" to effect, "identity" to identity, "approval" to approval,
            "limits" to clientMarketingBody("perCustomerPerDay" to perDay, "perEndpointPerHour" to perHour),
        ), issues)
    }

    companion object {
        /** A website visitor is anonymous, so a website chat only ever offers services for anyone. */
        fun fresh(provider: String, canAuto: Boolean) = AccountsServiceDraft(
            identity = if (provider == "web") "none" else "sender", approval = startingApproval("read", canAuto))

        fun of(record: JSONObject): AccountsServiceDraft {
            val capability = record.obj("capability")
            val connection = record.obj("connectorContext")
            val instance = capability.text("instanceId")
            return AccountsServiceDraft(
                name = record.text("name"), procedure = record.text("procedure"),
                fields = record.rows("fields").mapIndexed { index, field ->
                    AccountsServiceField(index.toLong(), field.text("name"), field.text("type"),
                        field.optBoolean("required"), field.optString("maxLength", "200"),
                        field.accountStrings("options").joinToString("\n"))
                },
                kind = capability.text("kind"), origins = capability.accountStrings("origins").joinToString("\n"),
                instance = instance, connection = connection,
                app = if (connection.text("instanceId") == instance) connection.text("appKey") else "",
                tools = capability.accountStrings("toolNames"), account = capability.text("accountId"),
                calendar = capability.text("calendarId").ifEmpty { "primary" },
                operations = capability.accountStrings("operations").ifEmpty { listOf("freebusy") },
                effect = record.text("effect"), identity = record.text("identity"), approval = record.text("approval"),
                approvalChosen = true,
                daily = record.obj("limits").optString("perCustomerPerDay", "5"),
                hourly = record.obj("limits").optString("perEndpointPerHour", "20"),
            )
        }
    }
}

private fun folded(value: String) = Normalizer.normalize(value, Normalizer.Form.NFC).lowercase()
private fun lines(value: String) = value.split("\n").map(String::trim).filter(String::isNotEmpty)
private fun whole(value: String, range: IntRange) = value.trim().toIntOrNull()?.takeIf { it in range }

/** The origin a line names when it is exactly an `https://` origin, in its canonical form. */
internal fun exactHttpsOrigin(value: String): String? {
    val text = value.trim()
    if ('?' in text || '#' in text) return null
    val uri = runCatching { URI(text).parseServerAuthority() }.getOrNull() ?: return null
    val host = uri.host?.lowercase() ?: return null
    if (!"https".equals(uri.scheme, true) || uri.userInfo != null || host.isEmpty() || '*' in host) return null
    if (uri.rawPath.orEmpty() !in listOf("", "/")) return null
    return "https://" + host + (if (uri.port == -1 || uri.port == 443) "" else ":${uri.port}")
}

internal val accountsServiceRefusals = mapOf(
    "NAME_TAKEN" to "services.refusals.nameTaken", "OPEN_REQUESTS" to "services.refusals.openRequests",
    "AUTOMATIC_NEEDS_MANAGER" to "services.refusals.notManager", "NO_TEAM_BROWSER" to "services.refusals.noBrowser",
    "CAPABILITY_UNAVAILABLE" to "services.refusals.capabilityUnavailable",
    "SENDER_ON_WEBSITE" to "services.refusals.senderOnWebsite",
    "SERVICES_UNAVAILABLE" to "services.refusals.unavailable", "SERVICE_LIMIT" to "services.refusals.tooMany",
)

internal fun accountsServiceRefusal(session: PageSession, error: Exception) =
    accountsRefusal(session, error, accountsServiceRefusals, "services.changeError")
