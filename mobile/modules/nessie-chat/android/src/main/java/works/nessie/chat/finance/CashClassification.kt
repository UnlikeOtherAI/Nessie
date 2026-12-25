package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.*
import java.math.BigDecimal

internal fun PageSession.cashLabel(key: String, vararg args: Pair<String, Any?>) = finance("cashLabels." + key, *args)
internal fun PageSession.cashLabelName(row: JSONObject) =
    row.text("name") + if (row.optBoolean("archived")) " · " + cashLabel("archived") else ""

private data class CashPart(val category: String, val amount: String)

private data class CashAllocation(val revision: Int, val splits: List<CashPart>, val tags: List<String>) {
    val used get() = splits.map { it.category }.toSet()
    fun command(data: JSONObject): JSONObject? {
        val money = data.obj("money")
        val labels = data.rows("labels")
        val scale = recordFinanceScales[money.text("currency")] ?: return null
        val target = money.text("amount").toBigDecimalOrNull() ?: return null
        if (!data.getBoolean("write") || data.obj("current").optInt("revision") != revision ||
            used.size != splits.size || splits.size > 20 || tags.size > 30 || tags.distinct().size != tags.size ||
            (splits.isNotEmpty() && data.getBoolean("transfer")) ||
            !labels.filter { it.text("group") == "category" }.map { it.id }.containsAll(used) ||
            !labels.filter { it.text("group") == "tag" }.map { it.id }.containsAll(tags)) return null
        var total = BigDecimal.ZERO
        val parts = JSONArray()
        for (part in splits) {
            val raw = financeDecimal(part.amount, scale, signed = true) ?: return null
            val amount = raw.toBigDecimal()
            if (amount.signum() == 0 || amount.signum() != target.signum()) return null
            parts.put(JSONObject().put("categoryId", part.category).put("amount", raw))
            total += amount
        }
        if (splits.isNotEmpty() && target.compareTo(total) != 0) return null
        return JSONObject().put("expectedRevision", revision).put("splits", parts).put("tagIds", JSONArray(tags))
    }
}

@Composable
internal fun CashClassification(session: PageSession, id: String, allowed: () -> Boolean) {
    var history by remember { mutableStateOf(false) }
    var trail by remember { mutableStateOf(emptyList<Int>()) }
    var editing by remember { mutableStateOf(false) }
    var saved by remember { mutableStateOf(false) }
    val path = "cash/transactions/$id/classification"
    val actions = rememberActions()
    key(trail) {
        val cursor = trail.lastOrNull()?.let { "&before=$it" }.orEmpty()
        FinanceRead(session, actions, {
            session.financeRead("$path?attribution=names$cursor").apply {
                require(text("entryId") == id && get("write") is Boolean && get("transfer") is Boolean &&
                    getJSONArray("labels").length() == rows("labels").size && rows("labels").all { financeId(it.id) } &&
                    (isNull("current") || obj("current").getInt("revision") > 0))
                getJSONArray("history")
            }
        }) { data, valid ->
            val money = data.obj("money")
            val labels = data.rows("labels")
            val row = data.obj("current")
            val current = { allowed() && valid() }
            when {
                history -> {
                    for (record in data.rows("history")) ClassificationFacts(session, record, money, emptyList(), true)
                    NessieSection {
                        if (trail.isNotEmpty()) NessieListRow(session.cashLabel("newer"), onClick = { trail = trail.dropLast(1) })
                        if (!data.isNull("nextBefore")) NessieListRow(session.cashLabel("older"),
                            onClick = { trail = trail + data.getInt("nextBefore") })
                        NessieListRow(session.cashLabel("backToCurrent"), onClick = { history = false; trail = emptyList() })
                    }
                }
                editing && data.getBoolean("write") -> ClassificationEditor(session, data, path, current,
                    cancel = { editing = false }, saved = { saved = true; editing = false; actions.refresh() })
                else -> {
                    ClassificationFacts(session, row, money, labels, false)
                    if (saved) NessiePageMargin { NessieNotice(session.cashLabel("savedClassification"), tone = NessieTone.Success) }
                    val available = labels.any {
                        !it.optBoolean("archived") && (it.text("group") == "tag" || !data.getBoolean("transfer"))
                    } || row.rows("splits").isNotEmpty() || row.rows("tags").isNotEmpty()
                    NessieSection {
                        if (data.getBoolean("write") && available) NessieListRow(session.cashLabel("edit"),
                            accessory = NessieRowAccessory.Chevron, onClick = { if (current()) { editing = true; saved = false } })
                        if (data.rows("history").isNotEmpty()) NessieListRow(session.cashLabel("history"),
                            accessory = NessieRowAccessory.Chevron, onClick = { history = true })
                        FinanceLink(session.finance("bankSettings.tabs.labels"), "/admin/finance?section=labels") {
                            if (current()) session.open(it)
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun ClassificationFacts(
    session: PageSession, row: JSONObject, money: JSONObject, labels: List<JSONObject>, past: Boolean,
) {
    fun name(id: String, record: JSONObject) = labels.firstOrNull { it.id == id }?.let { session.cashLabelName(it) } ?: record.text("name")
    NessieSection(title = if (past) session.copy.date(row.text("savedAt")) else session.cashLabel("classification")) {
        val splits = row.rows("splits")
        if (splits.isEmpty()) NessieValueRow(session.cashLabel("category"), session.cashLabel("uncategorized"))
        for (part in splits) NessieValueRow(name(part.text("categoryId"), part),
            financeAmount(money, session.copy.locale, part.text("amount")))
        val tags = row.rows("tags").joinToString(", ") { name(it.id, it) }
        NessieValueRow(session.cashLabel("tags"), tags.ifEmpty { session.cashText("none") })
        if (past) NessieValueRow(session.cashLabel("actor"), row.text("actorName").ifEmpty { session.cashLabel("actorUnavailable") })
    }
}

@Composable
private fun ClassificationEditor(
    session: PageSession, data: JSONObject, path: String, current: () -> Boolean, cancel: () -> Unit, saved: () -> Unit,
) {
    val row = data.obj("current")
    var draft by remember {
        mutableStateOf(CashAllocation(row.optInt("revision"),
            row.rows("splits").map { CashPart(it.text("categoryId"), it.text("amount")) }, row.rows("tags").map { it.id }))
    }
    val start = remember { draft }
    FinanceUnsaved(draft != start)
    val money = data.obj("money")
    val categories = data.rows("labels").filter { it.text("group") == "category" }
    val tags = data.rows("labels").filter { it.text("group") == "tag" }
    NessiePageMargin {
        if (draft.revision != row.optInt("revision")) NessieNotice(session.cashLabel("classificationConflict"), tone = NessieTone.Warning)
        else {
            draft.splits.forEachIndexed { index, part ->
                fun update(value: CashPart) { draft = draft.copy(splits = draft.splits.toMutableList().apply { set(index, value) }) }
                val available = categories.filter { it.id == part.category || (!it.optBoolean("archived") && it.id !in draft.used) }
                NessieFormField(session.cashLabel("category"), isRequired = true) {
                    NessieSelect(session.cashText("choose"), part.category, { update(part.copy(category = it)) },
                        available.map { NessieOption(it.id, session.cashLabelName(it)) })
                }
                val amount = session.cashText("amount") + " · " + money.text("currency")
                NessieFormField(amount, isRequired = true) {
                    NessieTextField(part.amount, { update(part.copy(amount = it)) }, amount)
                }
                NessieButton(session.cashLabel("removeCategory"), {
                    draft = draft.copy(splits = draft.splits.toMutableList().apply { removeAt(index) })
                })
            }
            if (!data.getBoolean("transfer") && draft.splits.size < 20 && "" !in draft.used &&
                categories.any { !it.optBoolean("archived") && it.id !in draft.used }) {
                NessieButton(session.cashLabel(if (draft.splits.isEmpty()) "assignCategory" else "addSplit"), {
                    val amount = if (draft.splits.isEmpty()) money.text("amount") else ""
                    draft = draft.copy(splits = draft.splits + CashPart("", amount))
                })
            }
            if (draft.splits.size > 1) NessieNotice(session.cashLabel("splitHelp", "total" to financeAmount(money, session.copy.locale)))
            val free = tags.filter { !it.optBoolean("archived") && it.id !in draft.tags }
            if (draft.tags.size < 30 && free.isNotEmpty()) NessieFormField(session.cashLabel("tags")) {
                NessieSelect(session.cashLabel("addTag"), "", {
                    if (it !in draft.tags) draft = draft.copy(tags = draft.tags + it)
                }, free.map { NessieOption(it.id, session.cashLabelName(it)) })
            }
            for (tag in tags.filter { it.id in draft.tags }) {
                NessieButton(session.cashLabel("removeTagNamed", "name" to session.cashLabelName(tag)), {
                    draft = draft.copy(tags = draft.tags - tag.id)
                })
            }
            val command = draft.command(data)
            if (command == null) NessieNotice(session.cashLabel("checkSplit"), tone = NessieTone.Warning)
            CashSave(session, session.cashLabel("saveClassification"), command, current, path) { saved() }
        }
        NessieButton(session.finance("cancel"), cancel)
    }
}
