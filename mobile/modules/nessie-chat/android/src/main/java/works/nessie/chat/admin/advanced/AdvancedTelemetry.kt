package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

private const val TELEMETRY_LEDGER = "/api/v1/billing-platform/ledger/"

/** Numbers of the usage pages, written the way a person reads them. */
private class AdvancedUsage(private val session: AdminSession) {
    private val copy = AdvancedCopy(session)

    fun amount(row: JSONObject, name: String): String = copy.number(row.advancedNumber(name) ?: 0)
    fun cost(row: JSONObject, name: String): String = copy.money(row.advancedNumber(name) ?: 0.0)

    /** How many of something, in words. [key] names the plural forms. */
    fun counted(key: String, row: JSONObject, name: String): String {
        val count = row.advancedNumber(name) ?: 0.0
        val form = count.coerceAtMost(1e9).toInt()
        return copy.adminCount(key, form, "formattedCount" to copy.number(count))
    }

    fun spent(row: JSONObject, input: String, output: String): String = session.adminText(
        "operations.telemetry.inputOutput", "input" to amount(row, input), "output" to amount(row, output),
    )

    /** A cost nobody can work out because no model in it has a price is said, not shown as zero. */
    fun estimate(row: JSONObject): String {
        val unpriced = row.advancedNumber("unpricedTokens") ?: 0.0
        return if (unpriced > 0 && unpriced >= (row.advancedNumber("totalTokens") ?: 0.0))
            session.adminText("opsBudget.presentation.noPrice")
        else cost(row, "estimatedCost")
    }

    fun bytes(row: JSONObject, name: String): String {
        var value = (row.advancedNumber(name) ?: 0.0).coerceAtLeast(0.0)
        val units = listOf("B", "KB", "MB", "GB", "TB")
        var unit = 0
        while (value >= 1024 && unit < units.lastIndex) {
            value /= 1024
            unit++
        }
        val digits = if (unit == 0) 0 else if (value >= 10) 1 else 2
        return copy.number(value, digits) + " " + session.adminText("opsBudget.presentation.units." + units[unit])
    }

    fun outcome(outcome: String): String = when (outcome) {
        "cancelled" -> session.adminText("operations.telemetry.outcome.cancelled")
        "completed" -> session.adminText("operations.telemetry.outcome.completed")
        "failed" -> session.adminText("operations.telemetry.outcome.failed")
        "running" -> session.adminText("operations.telemetry.details.outcomeStillRunning")
        "unknown" -> session.adminText("operations.telemetry.details.outcomeNoRun")
        else -> outcome
    }
}

/** What running Nessie used and what that is estimated to cost. Internal numbers, not what a customer pays. */
@Composable
internal fun AdvancedTelemetryScreen(session: AdminSession) {
    val usage = remember(session) { AdvancedUsage(session) }
    var version by remember { mutableIntStateOf(0) }
    AdminScreen(session.page, session.adminText("operations.telemetry.title"), onRefresh = { version++ }) {
        TokenUsage(session, usage, version)
        OutcomeUsage(session, usage, version)
        FileUsage(session, usage, version)
        ConnectorUsage(session, usage, version)
    }
}

@Composable
private fun TokenUsage(session: AdminSession, usage: AdvancedUsage, version: Int) {
    var group by remember { mutableStateOf("model") }
    NessieSectionHeader(session.adminText("operations.telemetry.details.tokens"))
    AdvancedChoice(
        session.adminText("operations.telemetry.details.breakTokensBy"), group, { group = it },
        listOf(
            NessieOption("model", session.adminText("operations.telemetry.details.group.model")),
            NessieOption("provider", session.adminText("operations.telemetry.details.group.provider")),
            NessieOption("channelId", session.adminText("operations.telemetry.details.group.conversation")),
            NessieOption("runId", session.adminText("operations.telemetry.details.group.run")),
        ),
    )
    AdvancedRead(
        session, group, session.adminText("operations.telemetry.tokenLoadFailed"), version = version,
        load = { session.get(TELEMETRY_LEDGER + "tokens/summary?groupBy=" + group) },
    ) { found ->
        val unpriced = (found.advancedNumber("totalUnpricedTokens") ?: 0.0) > 0
        NessiePageMargin {
            NessieStatGrid {
                NessieStatTile(
                    session.adminText("operations.telemetry.details.tokens"), usage.amount(found, "totalTokens"),
                    caption = usage.spent(found, "totalInputTokens", "totalOutputTokens"),
                )
                NessieStatTile(
                    session.adminText("operations.telemetry.estimatedCost"), usage.cost(found, "totalEstimatedCost"),
                    caption = if (!unpriced) null else usage.counted(
                        "operations.telemetry.details.unpricedTokens", found, "totalUnpricedTokens",
                    ),
                    tone = if (unpriced) NessieTone.Warning else NessieTone.Neutral,
                )
            }
        }
        Month(session, usage, version)
        val rows = found.rows("breakdowns")
        if (rows.isEmpty()) NessieEmptyState(session.adminText("operations.telemetry.details.noTokens"))
        else AdvancedPages(session, rows, { it.text("key") }) { row ->
            NessieListRow(
                row.text("key"), meta = usage.estimate(row),
                subtitle = usage.counted("operations.telemetry.details.tokenCount", row, "totalTokens") + " · " +
                    usage.spent(row, "inputTokens", "outputTokens"),
            )
        }
    }
}

@Composable
private fun Month(session: AdminSession, usage: AdvancedUsage, version: Int) {
    AdvancedRead(
        session, "month", session.adminText("operations.telemetry.tokenLoadFailed"), version = version,
        load = { session.get(TELEMETRY_LEDGER + "tokens/monthly-estimate") },
    ) { month ->
        NessieSection {
            NessieListRow(
                session.adminText("operations.telemetry.details.estimatedMonth"),
                subtitle = session.adminText(
                    "operations.telemetry.dayOf", "day" to usage.amount(month, "daysElapsed"),
                    "total" to usage.amount(month, "daysInMonth"),
                ),
                meta = usage.cost(month, "projectedMonthlyCost"),
            )
        }
    }
}

@Composable
private fun OutcomeUsage(session: AdminSession, usage: AdvancedUsage, version: Int) {
    NessieSectionHeader(session.adminText("operations.telemetry.spendByOutcome"))
    AdvancedText(session.adminText("operations.telemetry.details.outcomeDescription"))
    AdvancedRead(
        session, "outcomes", session.adminText("operations.telemetry.details.outcomeError"), version = version,
        load = { session.get(TELEMETRY_LEDGER + "tokens/by-outcome").rows("outcomes") },
    ) { outcomes ->
        if (outcomes.isEmpty()) NessieEmptyState(session.adminText("operations.telemetry.details.noRuns"))
        else NessieSection {
            outcomes.forEach { row ->
                key(row.text("outcome")) {
                    NessieListRow(
                        usage.outcome(row.text("outcome")), meta = usage.cost(row, "estimatedCost"),
                        subtitle = usage.counted("operations.telemetry.details.runsCount", row, "runCount") +
                            " · " + usage.counted("operations.telemetry.details.tokenCount", row, "totalTokens"),
                    )
                }
            }
        }
    }
}

@Composable
private fun FileUsage(session: AdminSession, usage: AdvancedUsage, version: Int) {
    NessieSectionHeader(session.adminText("operations.telemetry.details.files"))
    AdvancedRead(
        session, "files", session.adminText("operations.telemetry.fileLoadFailed"), version = version,
        load = { session.get(TELEMETRY_LEDGER + "files/summary") },
    ) { found ->
        NessieSection {
            NessieListRow(
                session.adminText("operations.telemetry.stored"), meta = usage.bytes(found, "currentStoredBytes"),
                subtitle = usage.counted(
                    "operations.telemetry.details.fileCount", found, "currentAttachmentCount",
                ),
            )
            NessieListRow(
                session.adminText("operations.telemetry.uploaded"), meta = usage.bytes(found, "uploadBytes"),
            )
            NessieListRow(
                session.adminText("operations.telemetry.downloaded"), meta = usage.bytes(found, "downloadBytes"),
            )
            NessieListRow(
                session.adminText("operations.telemetry.transfers"), meta = usage.bytes(found, "totalTransferBytes"),
                subtitle = usage.counted(
                    "operations.telemetry.details.transferCount", found, "totalTransferEvents",
                ),
            )
        }
        val kinds = found.rows("breakdowns")
        if (kinds.isNotEmpty()) NessieSection {
            kinds.forEach { row ->
                key(row.text("key")) {
                    NessieListRow(
                        when (val name = row.text("key")) {
                            "download" -> session.adminText("operations.telemetry.details.downloads")
                            "upload" -> session.adminText("operations.telemetry.details.uploads")
                            else -> name
                        },
                        subtitle = session.adminText("operations.telemetry.details.events") + " · " +
                            usage.amount(row, "events"),
                        meta = usage.bytes(row, "bytes"),
                    )
                }
            }
        }
    }
}

@Composable
private fun ConnectorUsage(session: AdminSession, usage: AdvancedUsage, version: Int) {
    var group by remember { mutableStateOf("connectorType") }
    NessieSectionHeader(session.adminText("operations.telemetry.details.connections"))
    AdvancedText(session.adminText("operations.telemetry.details.connectorDescription"))
    AdvancedChoice(
        session.adminText("operations.telemetry.details.breakConnectionsBy"), group, { group = it },
        listOf(
            NessieOption("connectorType", session.adminText("operations.telemetry.details.group.kind")),
            NessieOption("agentId", session.adminText("operations.telemetry.details.group.agent")),
            NessieOption("channelId", session.adminText("operations.telemetry.details.group.conversation")),
            NessieOption("connectorId", session.adminText("operations.telemetry.details.group.connection")),
            NessieOption("operation", session.adminText("operations.telemetry.details.group.operation")),
        ),
    )
    AdvancedRead(
        session, group, session.adminText("operations.telemetry.connectorLoadFailed"), version = version,
        load = { session.get(TELEMETRY_LEDGER + "connectors/summary?groupBy=" + group) },
    ) { found ->
        NessiePageMargin {
            NessieStatGrid {
                NessieStatTile(
                    session.adminText("operations.telemetry.details.calls"), usage.amount(found, "totalCalls"),
                )
                NessieStatTile(
                    session.adminText("operations.telemetry.estimatedCost"), usage.cost(found, "totalCost"),
                )
            }
        }
        val rows = found.rows("breakdowns")
        if (rows.isEmpty()) NessieEmptyState(session.adminText("operations.telemetry.details.noCalls"))
        else AdvancedPages(session, rows, { it.text("key") }) { row ->
            NessieListRow(
                row.text("key"), meta = usage.cost(row, "cost"),
                subtitle = usage.counted("operations.telemetry.details.callCount", row, "calls"),
            )
        }
    }
}
