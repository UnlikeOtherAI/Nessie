package works.nessie.chat

import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import org.json.JSONObject
import works.nessie.ui.*
import java.text.NumberFormat

/** Use the same denominators as the campaign report in SwiftUI. */
internal data class NewsletterMetrics(
    val sent: Int, val bounced: Int, val opened: Int, val clicked: Int, val left: Int,
) {
    constructor(counts: JSONObject) : this(counts.optInt("sent"), counts.optInt("bounced"),
        counts.optInt("opened"), counts.optInt("clicked"),
        counts.optInt("unsubscribedAll") + counts.optInt("unsubscribedList"))

    val delivered get() = (sent - bounced).coerceAtLeast(0)

    fun rate(key: String): Double {
        val base = if (key == "bounced") sent else delivered
        if (base <= 0) return 0.0
        val count = when (key) {
            "bounced" -> bounced
            "opened" -> opened
            "clicked" -> clicked
            "unsubscribed" -> left
            else -> error("Unknown newsletter metric")
        }
        return count.toDouble() / base
    }

    fun comparison(key: String, average: Double): String = when {
        average <= 0 -> "typical"
        rate(key) / average >= 1.2 -> "above"
        rate(key) / average <= 0.8 -> "below"
        else -> "typical"
    }
}

internal fun Collection<NewsletterMetrics>.averageRate(metric: String): Double =
    filter { it.delivered > 0 }.map { it.rate(metric) }.average().takeUnless(Double::isNaN) ?: 0.0

internal fun PageSession.newsletterPercent(): NumberFormat =
    NumberFormat.getPercentInstance(copy.locale).apply {
        maximumFractionDigits = 1
        minimumFractionDigits = 1
    }

@Composable
internal fun NewsletterPerformance(session: PageSession, campaigns: List<JSONObject>) {
    fun label(key: String, vararg values: Pair<String, Any?>) = newsletterCopy(session, "performance.$key", *values)
    val ranges = listOf("3m", "12m", "all")
    val range = session.uri.getQueryParameter("range")?.takeIf { it in ranges } ?: "12m"
    ClientMarketingChoice(label("rangeLabel"), range, ranges.map { it to label("range.$it") }) {
        session.open(clientMarketingQuery(newsletterHome, "tab" to "performance", "range" to it))
    }
    val sent = remember(campaigns, range) {
        val from = System.currentTimeMillis() - (if (range == "3m") 92L else 366L) * 86_400_000L
        campaigns.filter { it.text("status") == "sent" &&
            (range == "all" || (parseTime(it.text("sentAt"))?.time ?: 0) >= from) }
            .sortedBy { it.text("sentAt") }.associateWith { NewsletterMetrics(it.obj("counts")) }
    }
    if (sent.isEmpty()) {
        NessieEmptyState(label("empty"))
        return
    }
    val number = NumberFormat.getIntegerInstance(session.copy.locale)
    val percent = session.newsletterPercent()
    val metrics = listOf("opened", "clicked")
    val average = metrics.associateWith { sent.values.averageRate(it) }
    val left = sent.values.sumOf { it.left }
    NessieSection(title = newsletterCopy(session, "home.titles.performance")) {
        NessieValueRow(label("avgOpened"), percent.format(average.getValue("opened")))
        if (sent.size == 1) PageNote(sent.keys.single().clientMarketingLabel())
        else PageNote(label("sentCount", "count" to number.format(sent.size)))
        NessieValueRow(label("avgClicked"), percent.format(average.getValue("clicked")))
        PageNote(label("ofDelivered", "count" to number.format(sent.values.sumOf { it.delivered })))
        NessieValueRow(label("unsubscribed"), number.format(left))
        PageNote(label("unsubscribedDetail", "rate" to percent.format(sent.values.averageRate("unsubscribed"))))
        sent.maxByOrNull { it.value.left }?.takeIf { it.value.left > 0 }?.let { most ->
            PageNote(label("standsOut", "count" to number.format(most.value.left), "left" to most.key.clientMarketingLabel()))
        }
    }
    NessieSectionHeader(label("trend"))
    // The web's trend: the share that opened and that clicked, campaign by campaign.
    val day = java.time.format.DateTimeFormatter.ofPattern(
        android.text.format.DateFormat.getBestDateTimePattern(session.copy.locale, "d MMM"), session.copy.locale,
    ).withZone(java.time.ZoneId.systemDefault())
    val days = sent.keys.map { campaign ->
        parseTime(campaign.text("sentAt"))?.let { day.format(it.toInstant()) }.orEmpty()
    }
    NessiePageMargin {
        NessieSeriesChart(
            label("trend"), days,
            listOf("opened" to NessieTone.Accent, "clicked" to NessieTone.Success).map { (field, tone) ->
                NessieChartSeries(label(field), NessieChartTone.Status(tone), sent.values.map { it.rate(field) })
            },
            shape = NessieSeriesShape.Line, curve = NessieSeriesCurve.Smooth, format = { percent.format(it) },
            placeNames = sent.keys.mapIndexed { place, campaign ->
                listOf(campaign.clientMarketingLabel(), days[place]).filter(String::isNotEmpty).joinToString(", ")
            },
        )
    }
    NessieSection(title = label("ranked")) {
        for ((campaign, totals) in sent.entries.sortedByDescending { it.value.rate("opened") }) {
            val details = metrics.map { field ->
                val comparison = totals.comparison(field, average.getValue(field))
                val value = percent.format(totals.rate(field))
                val detail = if (comparison == "typical") value else "$value · " + label(comparison)
                newsletterCopy(session, "table.$field") + " " + detail
            } + (newsletterCopy(session, "table.left") + " " + number.format(totals.left))
            NessieListRow(campaign.clientMarketingLabel(), subtitle = details.joinToString("\n"), subtitleLines = Int.MAX_VALUE,
                meta = session.copy.date(campaign.text("sentAt")), accessory = NessieRowAccessory.Chevron, onClick = {
                    session.open("$newsletterHome/campaigns/${segment(campaign.id)}")
                })
        }
    }
}
