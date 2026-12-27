package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import org.json.JSONObject
import java.time.LocalDate

internal fun PageSession.compliance(key: String, vararg values: Pair<String, Any?>) =
    finance("compliance.$key", *values)

internal fun complianceFailure(error: Exception) = "compliance.errors." + when ((error as? PageFailure)?.code) {
    "HTTP_404" -> "notFound"
    "HTTP_409" -> "conflict"
    "HTTP_422" -> "adapterUnavailable"
    "HTTP_502" -> "fetchFailed"
    "HTTP_401", "HTTP_403" -> "denied"
    "HTTP_400" -> "invalid"
    else -> "unavailable"
}

private fun PageSession.admitsCompliance(row: JSONObject) =
    row.text("organizationId") == route.organization && row.text("teamId") == route.team

internal class ComplianceRead(
    val session: PageSession, val entities: FinanceEntities, val entity: String, val dashboard: JSONObject, val failure: String? = null,
) {
    companion object {
        suspend fun read(session: PageSession): ComplianceRead = coroutineScope {
            val raw = session.uri.getQueryParameter("entityId")
            val entitiesTask = async { session.source("entities") }
            val defaultDashboardTask = if (raw == null) {
                async<Result<JSONObject>> {
                    try { Result.success(dashboard(session, "")) }
                    catch (cancelled: CancellationException) { throw cancelled }
                    catch (error: Exception) { Result.failure(error) }
                }
            } else null
            val entities = session.financeEntities(entitiesTask.await().data)
            if (entities.invalid) {
                defaultDashboardTask?.cancel()
                return@coroutineScope ComplianceRead(session, entities, "", JSONObject(), "compliance.errors.invalid")
            }
            val entity = if (raw == null) "" else requireNotNull(entities.id)
            try {
                val data = defaultDashboardTask?.await()?.getOrThrow() ?: dashboard(session, entity)
                ComplianceRead(session, entities, entity, data)
            } catch (cancelled: CancellationException) { throw cancelled }
            catch (error: Exception) { ComplianceRead(session, entities, entity, JSONObject(), complianceFailure(error)) }
        }

        private suspend fun dashboard(session: PageSession, entity: String): JSONObject {
            val path = if (entity.isEmpty()) "compliance/dashboard" else "compliance/dashboard?entityId=$entity"
            val data = session.financeRead(path)
            LocalDate.parse(data.text("asOfDate"))
            data.getJSONObject("summary")
            for (key in listOf("obligations", "monitors", "recentChanges")) {
                val rows = data.rows(key)
                require(data.getJSONArray(key).length() == rows.size && rows.map { it.id }.distinct().size == rows.size &&
                    rows.all { financeId(it.id) && financeId(it.text("entityId")) &&
                        (entity.isEmpty() || entity == it.text("entityId")) && (key == "recentChanges" || session.admitsCompliance(it)) })
            }
            return data
        }

        suspend fun catalogue(session: PageSession): List<JSONObject> {
            val data = session.get("$FINANCE_API/compliance/catalogue")
            val rows = data.rows("countries")
            require(data.getJSONArray("countries").length() == rows.size && rows.map { it.text("countryCode") }.distinct().size == rows.size)
            for (row in rows) {
                val code = row.text("countryCode")
                require(code.length == 2 && row.getJSONArray("exports").length() == row.rows("exports").size &&
                    row.getJSONArray("registers").length() == row.rows("registers").size &&
                    row.rows("registers").all { it.text("countryCode") == code })
            }
            return rows
        }
    }
}

internal class ComplianceActions(private val page: PageActions) {
    val busy get() = page.busy != null
    var notice by mutableStateOf("")
        private set

    fun send(
        read: ComplianceRead, path: String, input: JSONObject, status: String, current: () -> Boolean,
        method: String = "POST", deadlineError: ((String) -> Unit)? = null,
    ) {
        if (!current() || busy) return
        notice = ""
        page.submitRecovering(path, { read.session.finance(complianceFailure(it)) }) {
            if (!current()) return@submitRecovering
            try {
                val result = read.session.exchange("$FINANCE_API/$path", method, input).getJSONObject("data")
                if (current()) {
                    notice = success(read, result, status)
                    page.refresh()
                }
            } catch (error: Exception) {
                if (error is CancellationException || deadlineError == null) throw error
                if (current()) deadlineError(deadlineSaveFailure(complianceFailure(error)))
            }
        }
    }

    private fun success(read: ComplianceRead, row: JSONObject, status: String): String {
        val session = read.session
        if (status == "seeded") {
            val items = row.rows("obligations")
            require(row.text("entityId") == read.entity && row.getJSONArray("obligations").length() == items.size &&
                items.all { session.admitsCompliance(it) && it.text("entityId") == read.entity })
            return session.compliance("status.seeded", "count" to items.size, "year" to row.getInt("taxYear").toString())
        }
        if (status == "check") {
            require(session.admitsCompliance(row.obj("monitor")))
            val event = row.optJSONObject("changeEvent") ?: return session.compliance("status.checkUnchanged")
            return session.compliance("status.checkChanged", "count" to event.getJSONArray("diffs").length())
        }
        require(financeId(row.id) && (status == "changeAcknowledged" || session.admitsCompliance(row)))
        return session.compliance("status.$status")
    }
}
