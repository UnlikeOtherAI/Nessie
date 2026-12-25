package works.nessie.chat

import androidx.compose.runtime.*
import java.text.DecimalFormatSymbols
import java.util.Date
import java.util.Locale
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.*

private class AdvancedPriceLine(val label: String, val value: String, val note: String)

/** What a model costs in credits, as this team's billing terms have it. Null until the prices are read. */
private class AdvancedModelPrice(
    private val session: AdminSession, private val raw: JSONObject?, private val loading: Boolean,
) {
    private val copy = AdvancedCopy(session)
    private val available = raw?.text("status") == "available"
    private val parts = raw?.rows("dimensions").orEmpty()
    private val timed = parts.any { it.text("time_band").isNotEmpty() }

    private fun figure(credits: String, missing: String): String {
        if (credits.isEmpty()) return missing
        val whole = credits.substringBefore('.').toBigIntegerOrNull()?.let { copy.number(it) } ?: return credits
        val fraction = credits.substringAfter('.', "")
        if (fraction.isEmpty()) return whole
        return whole + DecimalFormatSymbols.getInstance(session.page.copy.locale).decimalSeparator + fraction
    }

    val summary: String get() = when {
        loading -> session.adminText("aiModels.pricing.loading")
        raw == null || !available -> session.adminText("aiModels.pricing.unavailable")
        parts.isNotEmpty() -> session.adminText("aiModels.pricing.variable")
        else -> session.adminText(
            "aiModels.pricing.summary",
            "input" to figure(raw.text("input"), "—"), "output" to figure(raw.text("output"), "—"),
        )
    }

    val base: List<AdvancedPriceLine> get() {
        if (raw == null || !available || timed) return emptyList()
        val none = session.adminText("aiModels.pricing.unavailable")
        return listOfNotNull(
            AdvancedPriceLine(session.adminText("aiModels.pricing.input"), figure(raw.text("input"), none), ""),
            AdvancedPriceLine(session.adminText("aiModels.pricing.output"), figure(raw.text("output"), none), ""),
            if (raw.isNull("cached_input")) null else AdvancedPriceLine(
                session.adminText("aiModels.pricing.cachedInput"), figure(raw.text("cached_input"), none), "",
            ),
        )
    }

    val reason: String get() = when {
        timed -> session.adminText("aiModels.pricing.timeBands")
        loading -> session.adminText("aiModels.pricing.loading")
        raw == null -> session.adminText("aiModels.pricing.loadFailed")
        else -> session.adminText("aiModels.pricing.reasons." + raw.text("reason").ifEmpty { "missing" })
    }

    val dimensions: List<AdvancedPriceLine> get() = parts.map(::line)

    private fun line(item: JSONObject): AdvancedPriceLine {
        val expired = parseTime(item.text("evidence_expires_at"))?.let { it <= Date() } == true
        val direction = when {
            item.text("unit") != "cached_tokens" -> session.adminText("aiModels.pricing." + item.text("direction"))
            item.text("direction") == "input" -> session.adminText("aiModels.pricing.cachedInput")
            else -> item.text("label")
        }
        val band = item.text("time_band")
        val context = if (item.isNull("context_min") && item.isNull("context_max")) null else session.adminText(
            "aiModels.pricing.context", "min" to item.advancedCount("context_min"),
            "max" to (item.advancedNumber("context_max")?.toLong()?.toString() ?: "∞"),
        )
        val receipt = if (item.optBoolean("requires_provider_receipt")) {
            session.adminText("aiModels.pricing.receipt")
        } else null
        val conditions = listOfNotNull(
            item.text("endpoint"), item.text("service_tier"), item.text("region"), context, receipt,
        ).filter { it.isNotEmpty() }.joinToString(" · ")
        val unit = if (item.isNull("credits") && !expired) {
            session.adminText("aiModels.pricing.otherUnit", "unit" to item.text("unit"))
        } else ""
        return AdvancedPriceLine(
            if (band.isEmpty()) item.text("label")
            else session.adminText("aiModels.pricing." + band) + " · " + direction,
            if (expired) session.adminText("aiModels.pricing.expired")
            else figure(item.text("credits"), session.adminText("aiModels.pricing.unavailable")),
            listOf(conditions, unit).filter { it.isNotEmpty() }.joinToString("\n"),
        )
    }
}

private fun choiceKey(choice: JSONObject) = choice.text("provider") + "/" + choice.text("model")

/** Prices of the models in view, read again each minute. */
private class AdvancedModelPrices {
    val known = mutableStateMapOf<String, JSONObject>()
    var collects by mutableStateOf<Boolean?>(null)
    var loading by mutableStateOf(true)

    suspend fun follow(session: AdminSession, shown: List<JSONObject>) {
        if (shown.isEmpty()) return
        val pairs = JSONArray()
        shown.forEach { pairs.put(JSONObject().put("provider", it.text("provider")).put("model", it.text("model"))) }
        loading = true
        while (true) {
            try {
                val answer = session.post("/api/v1/inference/model-prices", JSONObject().put("models", pairs))
                answer.rows("models").forEach { known[choiceKey(it)] = it }
                collects = answer.optBoolean("paymentCollectionEnabled")
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: Exception) {
                // The rows say that prices are unavailable; the next minute asks again.
            }
            loading = false
            delay(60_000)
        }
    }

    fun of(session: AdminSession, choice: JSONObject): AdvancedModelPrice {
        val raw = known[choiceKey(choice)]
        return AdvancedModelPrice(session, raw, loading && raw == null)
    }
}

/** Every model this Nessie can run, what it costs, which levels use it, and a one-message test. */
@Composable
internal fun AdvancedTierCatalogue(session: AdminSession, settings: JSONObject, draft: AdvancedPlanDraft) {
    val copy = rememberAdvancedCopy(session)
    val prices = remember { AdvancedModelPrices() }
    var query by remember { mutableStateOf("") }
    var page by remember { mutableIntStateOf(1) }
    var pageSize by remember { mutableIntStateOf(25) }
    var selected by remember { mutableStateOf<JSONObject?>(null) }
    val terms = query.lowercase().split(Regex("\\s+")).filter { it.isNotEmpty() }
    val models = settings.rows("choices").filter { choice ->
        val text = listOf("displayName", "model", "providerDisplayName", "provider")
            .joinToString(" ") { choice.text(it) }.lowercase()
        terms.all { it in text }
    }
    val pageCount = maxOf(1, (models.size + pageSize - 1) / pageSize)
    val current = minOf(page, pageCount)
    val shown = models.drop((current - 1) * pageSize).take(pageSize)
    LaunchedEffect(shown.map(::choiceKey)) { prices.follow(session, shown) }

    fun summary(choice: JSONObject): String = (listOf(
        choice.text("providerDisplayName") + " · " + AdvancedHosting.region(session, choice),
        prices.of(session, choice).summary,
    ) + draft.uses(choice, session)).joinToString("\n")

    AdvancedText(session.adminText("aiModels.catalogue.intro"))
    NessiePageMargin {
        NessieSearchField(
            query,
            {
                query = it
                page = 1
            },
            placeholder = session.adminText("aiModels.catalogue.findPlaceholder"),
        )
    }
    AdvancedText(
        if (query.isEmpty()) copy.adminCount("aiModels.models.count", models.size)
        else copy.adminCount("aiModels.models.matching", models.size),
    )
    AdvancedNotice(session.adminText("aiModels.pricing.scope"))
    if (prices.collects == false) AdvancedNotice(session.adminText("aiModels.pricing.noCollection"))
    if (settings.isNull("choices")) {
        AdvancedNotice(session.adminText("aiModels.plan.catalogueUnavailable"), tone = NessieTone.Danger)
    } else if (shown.isEmpty()) {
        NessieEmptyState(
            if (query.isEmpty()) session.adminText("aiModels.models.noModels")
            else session.adminText("aiModels.models.noMatches"),
        )
    } else {
        NessieSection {
            shown.forEach { choice ->
                key(choiceKey(choice)) {
                    NessieListRow(
                        choice.text("model"), subtitle = summary(choice), subtitleLines = 12,
                        accessory = NessieRowAccessory.Chevron, onClick = { selected = choice },
                    )
                }
            }
        }
        AdminPager(session, current, pageCount, models.size, pageSize, onPage = { page = it }, onPageSize = {
            pageSize = it
            page = 1
        })
    }
    val open = selected
    NessieSheet(open?.text("model").orEmpty(), open != null, { selected = null }, size = NessieSheetSize.Large) {
        if (open != null) {
            AdvancedText(summary(open))
            ModelTest(session, open)
            PriceDetails(session, open, prices.of(session, open))
        }
    }
}

@Composable
private fun ModelTest(session: AdminSession, choice: JSONObject) {
    val actions = rememberAdvancedActions(session)
    var result by remember(choice) { mutableStateOf<JSONObject?>(null) }
    AdvancedButton(
        if (actions.busy == null) session.adminText("aiModels.models.table.test")
        else session.adminText("aiModels.models.testing"),
        loading = actions.busy != null,
    ) {
        actions.run("test", session.adminText("aiModels.models.testFailedToSend")) {
            result = null
            result = session.post(
                "/api/v1/inference/models/test",
                JSONObject().put("model", choice.text("model")).put("provider", choice.text("provider")),
            )
        }
    }
    result?.let { test ->
        AdvancedNotice(
            testSentence(session, choice, test),
            tone = if (test.optBoolean("ok")) NessieTone.Success else NessieTone.Danger,
        )
    }
    AdvancedOutcome(actions)
}

@Composable
private fun PriceDetails(session: AdminSession, choice: JSONObject, price: AdvancedModelPrice) {
    NessieSection {
        NessieValueRow(session.adminText("aiModels.pricing.modelName"), choice.text("displayName"))
        NessieValueRow(session.adminText("aiModels.pricing.providerId"), choice.text("provider"))
    }
    val base = price.base
    NessieSection(
        title = session.adminText("aiModels.pricing.heading"), footer = if (base.isEmpty()) price.reason else null,
    ) {
        (base + price.dimensions).forEachIndexed { index, line ->
            key(index) {
                NessieListRow(
                    line.label, subtitle = line.note.ifEmpty { null }, meta = line.value, subtitleLines = 6,
                )
            }
        }
    }
    AdvancedNotice(session.adminText("aiModels.pricing.estimate"))
}

private fun testSentence(session: AdminSession, choice: JSONObject, test: JSONObject): String {
    val model = "model" to choice.text("displayName")
    val provider = "provider" to choice.text("providerDisplayName")
    val seconds = "seconds" to String.format(Locale.ROOT, "%.1f", (test.advancedNumber("latencyMs") ?: 0.0) / 1000)
    val reply = test.text("reply")
    val reason = test.obj("failure").text("message")
    return when {
        test.optBoolean("ok") && reply.isEmpty() ->
            session.adminText("aiModels.models.testWorksNoReply", model, seconds)
        test.optBoolean("ok") -> session.adminText("aiModels.models.testWorks", model, seconds, "reply" to reply)
        reason.isEmpty() -> session.adminText("aiModels.models.testFailedNoReason", model, provider)
        else -> session.adminText("aiModels.models.testFailed", model, provider, "message" to reason)
    }
}
