package works.nessie.chat

import androidx.compose.runtime.*
import java.math.BigDecimal
import org.json.JSONObject
import works.nessie.ui.*

private const val PRICING = "/api/v1/billing-platform/ledger/tokens/pricing"

/** What each model costs per million tokens: the model service's published prices and the ones set here. */
@Composable
internal fun AdvancedPricingScreen(session: AdminSession) {
    val actions = rememberAdvancedActions(session)
    val copy = rememberAdvancedCopy(session)
    var adding by remember { mutableStateOf(false) }
    var replacing by remember { mutableStateOf<JSONObject?>(null) }
    var doomed by remember { mutableStateOf<JSONObject?>(null) }
    val saved = {
        adding = false
        replacing = null
        actions.refresh()
    }
    AdminScreen(session.page, session.adminText("opsBudget.pricing.title"), onRefresh = { actions.refresh() }) {
        AdvancedButton(
            session.adminText("opsBudget.pricing.addPrice"), variant = NessieButtonVariant.Primary,
        ) { adding = true }
        PriceUpkeep(session, actions, copy)
        AdvancedOutcome(actions)
        AdvancedServerPages(
            session, PRICING, emptyList(), actions.version, session.adminText("opsBudget.pricing.loadFailed"),
        ) { prices ->
            if (prices.isEmpty()) NessieEmptyState(session.adminText("opsBudget.pricing.noPrices"))
            else NessieSection {
                prices.forEachIndexed { index, price ->
                    key(index) {
                        PriceRow(session, copy, price) { published ->
                            if (published) replacing = price else doomed = price
                        }
                    }
                }
            }
        }
        NessieSheet(
            session.adminText("opsBudget.pricing.addPrice"), adding, { adding = false }, size = NessieSheetSize.Large,
        ) { PriceForm(session, JSONObject(), saved) }
        NessieSheet(
            session.adminText("opsBudget.pricing.setYourOwn"), replacing != null, { replacing = null },
            size = NessieSheetSize.Large,
        ) { replacing?.let { price -> PriceForm(session, price, saved) } }
    }
    NessieConfirm(
        isPresented = doomed != null, title = session.adminText("opsBudget.pricing.deleteTitle"),
        confirmTitle = session.adminText("opsBudget.pricing.delete"),
        cancelTitle = session.adminText("opsBudget.pricing.cancel"),
        onConfirm = {
            val id = doomed?.text("profileId").orEmpty()
            doomed = null
            actions.run("delete", session.adminText("opsBudget.pricing.deleteFailed")) {
                session.delete(PRICING + "/" + segment(id))
                actions.refresh()
                // Without the price set here the published one applies again, so it is read anew.
                val answer = advancedQuietly { session.post("$PRICING/sync") }
                if (answer.length() > 0) actions.notice = synchronised(session, copy, answer)
                actions.refresh()
            }
        },
        onDismiss = { doomed = null }, message = session.adminText("opsBudget.pricing.deleteBody"),
        destructive = true,
    )
}

private fun synchronised(session: AdminSession, copy: AdvancedCopy, answer: JSONObject): String = session.adminText(
    "opsBudget.pricing.syncSuccess", "count" to copy.number(answer.advancedCount("publishedModels")),
    "added" to copy.number(answer.advancedCount("added")),
    "updated" to copy.number(answer.advancedCount("updated")),
    "ownerPriced" to copy.number(answer.advancedCount("ownerPriced")),
    "events" to copy.number(answer.advancedCount("repricedEvents")),
)

@Composable
private fun PriceUpkeep(session: AdminSession, actions: AdvancedActions, copy: AdvancedCopy) {
    AdvancedButton(
        if (actions.busy == "sync") session.adminText("opsBudget.pricing.updating")
        else session.adminText("opsBudget.pricing.updatePublished"),
        loading = actions.busy == "sync", enabled = actions.busy == null,
    ) {
        actions.run("sync", session.adminText("opsBudget.pricing.syncFailed")) {
            actions.notice = synchronised(session, copy, session.post("$PRICING/sync"))
            actions.refresh()
        }
    }
    AdvancedText(session.adminText("opsBudget.pricing.repriceTitle"))
    AdvancedButton(
        if (actions.busy == "reprice") session.adminText("opsBudget.pricing.repricing")
        else session.adminText("opsBudget.pricing.reprice"),
        loading = actions.busy == "reprice", enabled = actions.busy == null,
    ) {
        actions.run("reprice", session.adminText("opsBudget.pricing.repriceFailed")) {
            val answer = session.post("/api/v1/billing-platform/ledger/tokens/recompute-costs")
            val unpriced = answer.advancedCount("unpricedPairs")
            actions.notice = listOf(
                session.adminText(
                    "opsBudget.pricing.repriceSuccess", "events" to copy.number(answer.advancedCount("updatedEvents")),
                ),
                if (unpriced == 0) ""
                else session.adminText("opsBudget.pricing.unpriced", "count" to copy.number(unpriced)).trim(),
            ).filter { it.isNotEmpty() }.joinToString(" ")
            actions.refresh()
        }
    }
}

@Composable
private fun PriceRow(session: AdminSession, copy: AdvancedCopy, price: JSONObject, open: (Boolean) -> Unit) {
    val published = price.text("source") == "provider_default"
    val pattern = price.text("modelPattern")
    fun rate(name: String): String = price.advancedNumber(name)?.let { copy.money(it, digits = 0..6) } ?: "—"
    val others = listOf(
        session.adminText("opsBudget.pricing.cachedInputRate") to "cachedInputPerMillion",
        session.adminText("opsBudget.pricing.cachedOutputRate") to "cachedOutputPerMillion",
        session.adminText("opsBudget.pricing.cacheReadRate") to "cacheReadPerMillion",
        session.adminText("opsBudget.pricing.cacheWriteRate") to "cacheWritePerMillion",
    ).filter { price.advancedNumber(it.second) != null }.map { it.first + ": " + rate(it.second) }
    val main = session.adminText(
        "opsBudget.pricing.inputOutputRates", "input" to rate("inputPerMillion"), "output" to rate("outputPerMillion"),
    )
    NessieListRow(
        price.text("provider") + " · " +
            if (pattern == "*") session.adminText("opsBudget.pricing.everyModel") else pattern,
        subtitle = (listOf(main) + others).joinToString("\n"),
        meta = if (published) session.adminText("opsBudget.pricing.publishedTitle")
            else session.adminText("opsBudget.pricing.ownPrices"),
        accessory = if (published) NessieRowAccessory.Chevron else null, subtitleLines = 6,
        onClick = { open(published) },
    )
}

/** The number as it is typed: a point for decimals and no grouping, in every language. */
private fun words(price: JSONObject, name: String): String =
    price.advancedNumber(name)?.let { BigDecimal(it.toString()).stripTrailingZeros().toPlainString() }.orEmpty()

private fun valid(text: String): Boolean =
    text.isBlank() || text.trim().toDoubleOrNull()?.let { it.isFinite() && it >= 0 } == true

private data class AdvancedPriceDraft(
    val provider: String, val pattern: String, val input: String, val output: String, val cacheRead: String,
    val cacheWrite: String,
) {
    val sound: Boolean
        get() = provider.isNotBlank() && pattern.isNotBlank() &&
            listOf(input, output, cacheRead, cacheWrite).all { valid(it) }

    fun body(): JSONObject {
        fun rate(text: String): Any = text.trim().toDoubleOrNull() ?: JSONObject.NULL
        return JSONObject().put("provider", provider.trim()).put("modelPattern", pattern.trim())
            .put("inputPerMillion", rate(input)).put("outputPerMillion", rate(output))
            .put("cacheReadPerMillion", rate(cacheRead)).put("cacheWritePerMillion", rate(cacheWrite))
            .put("currency", "USD").put("source", "manual")
    }
}

@Composable
private fun PriceForm(session: AdminSession, price: JSONObject, saved: () -> Unit) {
    val actions = rememberAdvancedActions(session)
    var draft by remember {
        mutableStateOf(
            AdvancedPriceDraft(
                price.text("provider"), price.text("modelPattern"), words(price, "inputPerMillion"),
                words(price, "outputPerMillion"), words(price, "cacheReadPerMillion"),
                words(price, "cacheWritePerMillion"),
            ),
        )
    }
    var tried by remember { mutableStateOf(false) }
    fun missing(text: String): String? =
        if (tried && text.isBlank()) session.adminText("opsBudget.pricing.requiredFields") else null
    fun wrong(text: String): String? =
        if (tried && !valid(text)) session.adminText("opsBudget.pricing.invalidRates") else null
    AdvancedNotice(session.adminText("opsBudget.pricing.dialogDescription"))
    AdvancedInput(
        session.adminText("opsBudget.pricing.provider"), draft.provider, { draft = draft.copy(provider = it) },
        required = true, help = session.adminText("opsBudget.pricing.providerHelp"),
        error = missing(draft.provider), code = true,
    )
    AdvancedInput(
        session.adminText("opsBudget.pricing.modelPattern"), draft.pattern, { draft = draft.copy(pattern = it) },
        placeholder = session.adminText("opsBudget.pricing.modelExample"), required = true,
        help = session.adminText("opsBudget.pricing.modelHelp"), error = missing(draft.pattern), code = true,
    )
    AdvancedText(session.adminText("opsBudget.pricing.currencyTokens"))
    AdvancedInput(
        session.adminText("opsBudget.pricing.inputRate"), draft.input, { draft = draft.copy(input = it) },
        error = wrong(draft.input), code = true,
    )
    AdvancedInput(
        session.adminText("opsBudget.pricing.outputRate"), draft.output, { draft = draft.copy(output = it) },
        error = wrong(draft.output), code = true,
    )
    AdvancedInput(
        session.adminText("opsBudget.pricing.cacheReadRate"), draft.cacheRead, { draft = draft.copy(cacheRead = it) },
        placeholder = session.adminText("opsBudget.pricing.inputRate"), error = wrong(draft.cacheRead), code = true,
    )
    AdvancedInput(
        session.adminText("opsBudget.pricing.cacheWriteRate"), draft.cacheWrite,
        { draft = draft.copy(cacheWrite = it) }, placeholder = session.adminText("opsBudget.pricing.inputRate"),
        error = wrong(draft.cacheWrite), code = true,
    )
    AdvancedOutcome(actions)
    AdvancedButton(
        if (actions.busy == null) session.adminText("opsBudget.pricing.save")
        else session.adminText("opsBudget.pricing.saving"),
        variant = NessieButtonVariant.Primary, loading = actions.busy != null,
    ) {
        tried = true
        if (draft.sound) actions.run("save", session.adminText("opsBudget.pricing.saveFailed")) {
            session.post(PRICING, draft.body())
            saved()
        }
    }
}
