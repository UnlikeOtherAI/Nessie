package works.nessie.chat

import android.net.Uri
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalUriHandler
import org.json.JSONObject
import works.nessie.ui.*
import java.util.UUID

internal fun PageSession.connection(key: String, vararg args: Pair<String, Any?>) = finance("bankSettings.$key", *args)

private const val CONNECTIONS = "$FINANCE_API/bank-connections"

private fun allows(action: String, row: JSONObject, data: JSONObject): Boolean {
    val provider = data.rows("providers").firstOrNull { it.id == "finapi" }
    val link = data.optBoolean("canLink")
    val manage = provider != null && link && row.text("provider") == "finapi" &&
        provider.text("environment") == row.text("environment")
    val status = row.text("status")
    return when (action) {
        "add" -> provider != null && link
        "start" -> manage && row.optBoolean("own") && status == "pending"
        "finish" -> link && row.optBoolean("own") && status in listOf("pending", "expired", "exchanging")
        "refresh" -> manage && status == "connected"
        "disconnect" -> data.optBoolean("canDisconnect") && status in listOf("connected", "disconnecting")
        else -> false
    }
}

private fun bankLink(text: String): String {
    val link = Uri.parse(text)
    require(link.scheme == "https" && link.userInfo == null && link.fragment == null &&
        link.encodedAuthority in listOf("webform-sandbox.finapi.io", "webform-live.finapi.io",
            "webform-sandbox.finapi.io:443", "webform-live.finapi.io:443"))
    val path = link.encodedPath.orEmpty()
    require(path.startsWith("/wf/") && financeId(path.removePrefix("/wf/")))
    return text
}

private suspend fun PageSession.sendBankAction(action: String, id: String): String {
    require(financeId(id))
    val result = post("$CONNECTIONS/$id/$action", JSONObject())
    require(result.id == id && result.text("status") in listOf("pending", "connected", "disconnected"))
    return result.text("status")
}

@Composable
internal fun BankConnections(session: PageSession) {
    val actions = rememberActions()
    val urls = LocalUriHandler.current
    var selected by remember { mutableStateOf("") }
    var attempted by remember { mutableStateOf(false) }
    var picker by remember { mutableStateOf(false) }
    var notice by remember { mutableStateOf("") }
    val keys = remember { mutableMapOf<String, String>() }
    FinanceScreen(session, session.connection("tabs.banks"), actions) {
        FinanceRead(session, actions, {
            session.financeRead("bank-connections").apply {
                require(optJSONArray("providers") != null && optJSONArray("connections") != null &&
                    rows("connections").all { financeId(it.id) })
            }
        }) { data, valid ->
            val rows = data.rows("connections")
            val current = rows.firstOrNull { it.id == selected }
            val add = allows("add", JSONObject(), data)
            fun execute(action: String, target: String) {
                val row = rows.firstOrNull { it.id == target } ?: JSONObject()
                if (!valid() || actions.busy != null || !allows(action, row, data)) return
                notice = ""
                actions.submit("bank", session.connection("retry")) {
                    try {
                        if (action == "start" || action == "add") {
                            val id = if (action == "add") keys.getOrPut(target) { UUID.randomUUID().toString() } else target
                            val input = JSONObject().put("id", id).put("provider", "finapi")
                            if (action == "add") input.put("bankId", target)
                            val data = session.post(session.booked(CONNECTIONS), input)
                            require(data.id == id && valid())
                            urls.openUri(bankLink(data.getString("url")))
                            keys.remove(target)
                            picker = false
                            selected = id
                        } else {
                            val outcome = session.sendBankAction(action, target)
                            if (action == "finish" && outcome == "pending") notice = "waiting"
                            if (action == "finish" && outcome == "connected" && valid()) session.sendBankAction("refresh", target)
                            if (action == "disconnect") selected = ""
                        }
                    } finally { actions.refresh() }
                }
            }
            LaunchedEffect(Unit) {
                val id = session.uri.getQueryParameter("bankReturn")?.lowercase()
                if (!attempted && id != null) {
                    attempted = true
                    if (rows.any { it.id == id && it.optBoolean("own") }) {
                        selected = id
                        execute("finish", id)
                    }
                }
            }
            FinanceSettingsTabs(session, "banks", valid)
            if (notice.isNotEmpty()) NessiePageMargin { NessieNotice(session.connection(notice)) }
            when {
                actions.busy != null -> NessieSpinner(label = session.cashText("loading"))
                picker && add -> BankPicker(session, { execute("add", it) }, { picker = false })
                current != null -> BankConnectionDetail(session, current, data, ::execute, { selected = ""; notice = "" })
                else -> NessieSection(title = session.connection("tabs.banks")) {
                    NessieNotice(session.connection("intro"))
                    if (add) {
                        val first = rows.none { it.text("status") in listOf("connected", "disconnecting") }
                        NessieButton(session.connection(if (first) "first" else "add"), { notice = ""; picker = true },
                            variant = NessieButtonVariant.Primary, fullWidth = true)
                    } else if (data.rows("providers").none { it.id == "finapi" }) NessieNotice(session.connection("unavailable"))
                    if (rows.isEmpty()) NessieNotice(session.connection("empty"))
                    for (row in rows) {
                        val status = session.connection("status." + row.text("status"))
                        val suffix = if (row.text("environment") == "sandbox") " · " + session.connection("sandbox") else ""
                        NessieListRow(row.text("institution").ifEmpty { session.connection("bank") },
                            subtitle = status + suffix, accessory = NessieRowAccessory.Chevron,
                            onClick = { selected = row.id; notice = "" })
                    }
                }
            }
            NessiePageMargin {
                NessieButton(session.finance("common.helpRail.guide"), {
                    urls.openUri("https://nessie.works/docs/clients#finance-bank-reconciliation")
                })
            }
        }
    }
}

@Composable
private fun BankConnectionDetail(
    session: PageSession, row: JSONObject, data: JSONObject, execute: (String, String) -> Unit, cancel: () -> Unit,
) {
    var confirm by remember(row.id) { mutableStateOf(false) }
    NessieSection(title = row.text("institution").ifEmpty { session.connection("bank") }) {
        NessieValueRow(session.connection("state"), session.connection("status." + row.text("status")))
        if (row.text("environment") == "sandbox") NessieNotice(session.connection("sandbox"))
        if (!row.isNull("refreshedAt")) NessieNotice(session.connection("asOf", "date" to session.copy.date(row.text("refreshedAt"))))
        for ((action, label) in mapOf("start" to "resume", "finish" to "check", "refresh" to "refresh")) {
            if (allows(action, row, data)) NessieButton(session.connection(label), { execute(action, row.id) })
        }
        if (allows("disconnect", row, data)) {
            if (confirm) NessieNotice(session.connection("confirm"), tone = NessieTone.Warning)
            NessieButton(session.connection("disconnect"), {
                if (confirm) execute("disconnect", row.id) else confirm = true
            })
        }
        NessieButton(session.finance("cancel"), { if (confirm) confirm = false else cancel() })
    }
    val snapshot = row.optJSONObject("snapshot") ?: return
    fun amount(item: JSONObject, key: String) = if (item.isNull(key)) "—"
        else listOf(item.text(key), item.text("currency")).filter(String::isNotEmpty).joinToString(" ")
    NessieSection(title = session.connection("accounts")) {
        for (item in snapshot.rows("accounts")) {
            val suffix = if (item.isNull("mask")) "" else " ··" + item.text("mask")
            NessieValueRow(item.text("name") + suffix, amount(item, "current"))
        }
    }
    var activity by remember(row.id) { mutableStateOf(false) }
    NessieSection {
        NessieDisclosure(session.connection("activity"), activity, { activity = it }) {
            val rows = snapshot.rows("transactions")
            if (!snapshot.optBoolean("transactionsReady")) NessieNotice(session.connection("preparing"))
            else if (rows.isEmpty()) NessieNotice(session.connection("noActivity"))
            else for (item in rows) {
                val parts = listOf(financeDay(item.text("date"), session.copy.locale), item.text("account"), amount(item, "amount"))
                val pending = if (item.optBoolean("pending")) " · " + session.connection("pendingPayment") else ""
                NessieListRow(item.text("description"), subtitle = parts.joinToString(" · ") + pending)
            }
        }
    }
}
