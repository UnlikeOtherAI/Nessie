package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*
import java.time.Instant

private data class DevAccount(
    val key: String, val subscription: JSONObject, val computers: List<JSONObject>, val stale: Boolean,
)

/** How one subscription is told apart from another across computers. */
private class DevAccountIdentity(subscriptions: List<JSONObject>) {
    private val emails = mutableMapOf<String, MutableSet<String>>()
    private val workspaces = mutableMapOf<String, MutableSet<String>>()

    init {
        subscriptions.forEach { subscription ->
            val email = clean(subscription.text("account"))
            val key = subscription.text("accountKey")
            if (email.isNotEmpty() && key.isNotEmpty()) {
                emails.getOrPut(subscription.text("provider") + ":" + key) { mutableSetOf() }.add(email)
            }
        }
        subscriptions.forEach { subscription ->
            val workspace = subscription.text("workspaceKey")
            of(subscription)?.takeIf { workspace.isNotEmpty() }
                ?.let { workspaces.getOrPut(it) { mutableSetOf() }.add(workspace) }
        }
    }

    private fun clean(value: String) = value.trim().lowercase()

    private fun of(subscription: JSONObject): String? {
        val provider = subscription.text("provider")
        val accountKey = subscription.text("accountKey")
        val known = emails[provider + ":" + accountKey]
        val value = clean(subscription.text("account")).ifEmpty { known?.singleOrNull() ?: accountKey }
        return if (value.isEmpty()) null else "$provider:$value"
    }

    fun key(subscription: JSONObject, computer: String, index: Int): String {
        val id = of(subscription)
        val known = workspaces[id]
        val own = subscription.text("workspaceKey")
        val workspace = own.ifEmpty { known?.singleOrNull().orEmpty() }
        val ambiguous = own.isEmpty() && (known?.size ?: 0) > 1
        return if (id != null && !ambiguous) "$id:$workspace"
        else "computer:$computer:${subscription.text("provider")}:${id.orEmpty()}:$index"
    }
}

/** Takes the newer reading of the same account, keeping what an older one alone still knows. */
private fun DevAccount.merged(next: DevAccount): DevAccount {
    val candidate = next.subscription
    val newer = candidate.text("checkedAt") > subscription.text("checkedAt")
    val fresher = candidate.text("checkedAt") == subscription.text("checkedAt") && stale && !next.stale
    var kept = subscription
    var old = stale
    if (candidate.rows("windows").isNotEmpty() && (kept.rows("windows").isEmpty() || newer || fresher)) {
        val account = candidate.text("account").ifEmpty { kept.text("account") }
        kept = JSONObject(candidate.toString()).apply { if (account.isNotEmpty()) put("account", account) }
        old = next.stale
    }
    if (kept.text("account").isEmpty() && candidate.text("account").isNotEmpty()) {
        kept = JSONObject(kept.toString()).put("account", candidate.text("account"))
    }
    return copy(subscription = kept, stale = old,
        computers = (computers + next.computers).distinctBy { it.id })
}

/** The web's `dashboardAccounts`, unchanged in what it merges and what it keeps apart. */
private fun devAccounts(computers: List<JSONObject>, readings: Map<String, DevMonitorReading>): List<DevAccount> {
    val visible = computers.mapNotNull { computer ->
        readings[computer.id]?.takeIf { it.subscriptionsVisible }
            ?.let { computer to it.snapshot?.rows("subscriptions").orEmpty() }
    }
    val identity = DevAccountIdentity(visible.flatMap { it.second })
    val groups = linkedMapOf<String, DevAccount>()
    visible.forEach { (computer, subscriptions) ->
        subscriptions.forEachIndexed { index, subscription ->
            val status = subscription.text("status")
            if (status in setOf("not_installed", "unsupported") && subscription.text("account").isEmpty() &&
                subscription.rows("windows").isEmpty()) return@forEachIndexed
            val key = identity.key(subscription, computer.id, index)
            val candidate = DevAccount(key, subscription, listOf(computer), status != "ready")
            groups[key] = groups[key]?.merged(candidate) ?: candidate
        }
    }
    return groups.values.toList()
}

private fun devAccountsEmpty(
    session: PageSession, computers: List<JSONObject>, readings: List<DevMonitorReading>,
): String {
    val one = computers.size == 1
    val key = when {
        readings.any { it.failed } ->
            if (readings.any { it.denied }) "accountsDenied" else "accountsUnavailable"
        readings.all { !it.online && !it.loading } -> if (one) "accountsOfflineComputer" else "accountsOffline"
        readings.any { it.loading || (it.subscriptionsVisible && it.snapshot == null) } -> "quotaLoading"
        readings.any { it.subscriptionsVisible } -> "noAccounts"
        else -> if (one) "privateComputer" else "privateAccounts"
    }
    return session.dev("dashboard.$key", "computer" to devNames(session, computers))
}

private fun devNames(session: PageSession, computers: List<JSONObject>) =
    android.icu.text.ListFormatter.getInstance(session.copy.locale).format(computers.map { it.text("label") })

/** The subscription accounts the computers report. Duplicate installations report the same allowance,
 * so one account is one row however many computers are signed in to it. */
@Composable
internal fun DevMonitorAccounts(
    session: PageSession, computers: List<JSONObject>, readings: Map<String, DevMonitorReading>,
) {
    val accounts = devAccounts(computers, readings)
    val all = computers.map { readings[it.id] ?: DevMonitorReading() }
    NessieSection(title = session.dev("dashboard.accounts")) {
        if (all.any { it.subscriptionsVisible && it.snapshot?.optBoolean("subscriptionsIncomplete") == true }) {
            CardText(session.dev("dashboard.accountsIncomplete"))
        }
        if (accounts.isEmpty()) CardText(devAccountsEmpty(session, computers, all))
        accounts.forEach { account -> key(account.key) { DevMonitorAccount(session, account) } }
    }
}

@Composable
private fun DevMonitorAccount(session: PageSession, account: DevAccount) {
    val subscription = account.subscription
    val provider = subscription.text("provider")
    val status = subscription.text("status")
    val windows = subscription.rows("windows")
    val primary = windows.find { it.text("kind") == "weekly" } ?: windows.find { it.text("kind") == "monthly" }
        ?: windows.firstOrNull()
    fun label(window: JSONObject): String {
        val id = window.text("id")
        if (provider == "cursor" && id in setOf("totalPercentUsed", "autoPercentUsed", "apiPercentUsed")) {
            return session.dev("dashboard.cursorWindows.$id")
        }
        val kind = session.devWord("subscriptions.window", window.text("kind"))
        val named = window.text("label")
        return when {
            named.isEmpty() -> kind
            provider == "antigravity" -> "$named · $kind"
            else -> named
        }
    }
    fun left(window: JSONObject): String {
        val value = window.optDouble("remainingPercent")
        return if (value.isNaN()) "—" else session.dev("subscriptions.remaining", "value" to Math.round(value))
    }
    val program = session.devWord("subscriptions.program", provider)
    val email = if (status == "signed_out") "" else subscription.text("account")
    val identity = email.ifEmpty {
        if (status == "signed_out") "" else session.dev(
            if (subscription.text("accountKey").isEmpty()) "dashboard.accountUnknown" else "dashboard.accountUnnamed")
    }
    NessieListRow(devDetails(program, subscription.text("plan")),
        subtitle = listOf(identity, account.computers.joinToString(" · ") { it.text("label") })
            .filter(String::isNotEmpty).joinToString("\n"),
        meta = primary?.let(::left) ?: "—")
    (listOfNotNull(primary) + windows.filter { it !== primary }).forEach { window ->
        val headline = window === primary
        val resets = devInstant(window.text("resetsAt"))
        val due = resets != null && !resets.isAfter(Instant.now())
        val countdown = when {
            resets == null -> ""
            due -> session.dev("dashboard.resetDue")
            else -> devDuration(session, resets.toEpochMilli() - System.currentTimeMillis())
        }
        val title = if (headline && !due && countdown.isNotEmpty()) {
            session.dev("dashboard.windowResetsIn", "window" to label(window))
        } else label(window)
        val extra = if (due || countdown.isEmpty()) countdown else session.dev("dashboard.resetIn") + " " + countdown
        NessieListRow(title, subtitle = if (headline || extra.isEmpty()) null else extra,
            meta = if (headline) countdown.ifEmpty { "—" } else left(window))
    }
    val credits = subscription.obj("resetCredits").optInt("availableCount")
    if (credits > 0) CardText(session.dev("dashboard.resetCredits", "count" to credits))
    val names = devNames(session, account.computers)
    if (status != "ready") {
        val key = if (status == "signed_out" && subscription.text("account").isNotEmpty()) {
            "dashboard.accountReadFailed"
        } else "subscriptions.status.$status"
        NessieNotice(
            if (subscription.text("source") == "sysmon") session.dev("dashboard.grokSource", "computer" to names)
            else session.dev(key, "program" to program, "computer" to names),
            tone = NessieTone.Warning)
    }
    val checked = devInstant(subscription.text("checkedAt"))
    if (checked != null && checked.isBefore(Instant.now().minusSeconds(90)) && windows.isNotEmpty()) {
        CardText(session.dev("dashboard.accountStale", "time" to session.recordSince(subscription.text("checkedAt"))))
    }
}
