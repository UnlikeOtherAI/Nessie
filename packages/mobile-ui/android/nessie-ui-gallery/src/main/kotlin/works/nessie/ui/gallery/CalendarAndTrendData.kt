package works.nessie.ui.gallery

import works.nessie.ui.*

internal val calendarTicks = listOf(
    NessieCalendarTick(0.0, "08:00"), NessieCalendarTick(0.5, "12:00"), NessieCalendarTick(1.0, "16:00"),
)

internal fun calendarLanes(select: (String) -> Unit) = listOf(
    NessieCalendarLane("Ana Novak", "09:00–16:00", listOf(NessieCalendarSpan(0.125, 1.0)), listOf(
        NessieCalendarBlock(NessieCalendarSpan(0.25, 0.5), "Planning · 10:00–12:00") { select("Planning") },
        NessieCalendarBlock(NessieCalendarSpan(0.375, 0.625), "Review · 11:00–13:00") { select("Review") },
    ), onLabelClick = { select("Ana Novak") }),
    NessieCalendarLane("Sam Lee", "08:00–14:00", listOf(NessieCalendarSpan(0.0, 0.75)), listOf(
        NessieCalendarBlock(NessieCalendarSpan(0.5, 0.75), "Available · 12:00–14:00", NessieTone.Success),
    )),
)

internal val trendValues = listOf("Mon" to 4, "Tue" to 7, "Wed" to 6)
internal val trendCategories = trendValues.map { it.first }
internal val trendSeries = listOf(
    NessieChartSeries(
        "Closed tickets", NessieChartTone.Status(NessieTone.Success), trendValues.map { it.second.toDouble() },
    ),
)
