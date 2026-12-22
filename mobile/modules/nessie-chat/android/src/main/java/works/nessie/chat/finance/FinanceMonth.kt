package works.nessie.chat

import java.time.YearMonth
import java.util.Locale

internal class FinanceMonth(val value: String) {
    private val period = YearMonth.parse(value)
    val until = period.atEndOfMonth().toString()
    val previous = period.minusMonths(1).toString()
    val models = listOf("internal") + if (period.year == 2026) {
        "AT BE BG CY CZ DE DK EE ES FI FR GB GR HR HU IE IT LT LU LV MT NL PL PT RO SE SI SK"
            .lowercase(Locale.ROOT).split(" ").map { "accountant-" + it }
    } else emptyList()

    init {
        require(period.year in 1..9999 && period.toString() == value)
    }
}
