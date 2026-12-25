package works.nessie.chat

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import kotlinx.coroutines.CancellationException

/** What the Filter sheet holds while it is open: the conditions as the person edits them, the one
 * whose editors are open, and the other tables a lookup can read. Apply turns the draft back into
 * the filter the list runs. */
internal class TableFilterDraftModel(private val session: PageSession, private val tableId: String) {
    /** The conditions; empty when there is no filter. */
    var draft by mutableStateOf(TableFilterDraft())
    /** The filter on show is more detailed than the sheet can draw. It stays as it is until cleared. */
    var undrawable by mutableStateOf(false)
    /** The condition whose editors are open. */
    var editing by mutableStateOf<String?>(null)
    /** The team's other tables, which a lookup can read. */
    var tables by mutableStateOf<List<TableItem>>(emptyList())
        private set
    /** The columns of a table a lookup reads, by the table's key. */
    var lookupColumns by mutableStateOf<Map<String, List<TableColumn>>>(emptyMap())
        private set
    /** The sentence for a read of the other tables, or of one of them, that failed. */
    var lookupProblem by mutableStateOf<String?>(null)
        private set

    /** Every field a query can name: the columns and the five every row has. */
    var fields: Map<String, TableQueryField> = emptyMap()
        private set
    /** The columns a person picks a condition's column from. */
    var pickable: List<TableQueryField> = emptyList()
        private set

    /** Starts from the filter on show, with the table's fields. */
    fun prepare(filter: TablePredicate?, fields: Map<String, TableQueryField>, pickable: List<TableQueryField>) {
        val held = tableFilterDraft(filter, fields)
        draft = held ?: TableFilterDraft()
        undrawable = held == null && filter != null
        this.fields = fields
        this.pickable = pickable
        editing = null
    }

    val tableNames: Map<String, String> get() = tables.associate { it.key to it.name }

    /** The filter the draft is, for the list to run; null when no condition is finished. */
    val predicate: TablePredicate? get() = tableFilterPredicate(draft, fields, session.copy.locale)

    fun update(id: String, change: (TableCondition) -> TableCondition) {
        fun changed(condition: TableCondition) = if (condition.id == id) change(condition) else condition
        draft = draft.copy(
            items = draft.items.map { item ->
                when (item) {
                    is TableFilterItem.Condition -> TableFilterItem.Condition(changed(item.condition))
                    is TableFilterItem.Group ->
                        TableFilterItem.Group(item.group.copy(conditions = item.group.conditions.map(::changed)))
                }
            },
        )
    }

    /** Whether all the conditions have to match or any of them: of the list, or of one group. */
    fun setMatch(match: TableMatch, group: String?) {
        if (group == null) {
            draft = draft.copy(match = match)
            return
        }
        draft = draft.copy(items = draft.items.map { inGroup(it, group) { held -> held.copy(match = match) } })
    }

    private fun inGroup(
        item: TableFilterItem, group: String, change: (TableConditionGroup) -> TableConditionGroup,
    ): TableFilterItem =
        if (item is TableFilterItem.Group && item.group.id == group) TableFilterItem.Group(change(item.group))
        else item

    /** A new condition on the first column no condition names yet; its editors open. */
    fun addCondition(group: String?) {
        val condition = TableCondition(freshField() ?: return)
        draft = if (group == null) {
            draft.copy(items = draft.items + TableFilterItem.Condition(condition))
        } else {
            draft.copy(
                items = draft.items.map {
                    inGroup(it, group) { held -> held.copy(conditions = held.conditions + condition) }
                },
            )
        }
        editing = condition.id
    }

    fun addGroup() {
        val condition = TableCondition(freshField() ?: return)
        val group = TableConditionGroup(match = TableMatch.ANY, conditions = listOf(condition))
        draft = draft.copy(items = draft.items + TableFilterItem.Group(group))
        editing = condition.id
    }

    /** Takes a condition or a group out; a group left empty goes with its last condition. */
    fun remove(id: String) {
        draft = draft.copy(
            items = draft.items.mapNotNull { item ->
                when (item) {
                    is TableFilterItem.Condition -> if (item.condition.id == id) null else item
                    is TableFilterItem.Group -> {
                        val left = item.group.conditions.filter { it.id != id }
                        if (item.group.id == id || left.isEmpty()) null
                        else TableFilterItem.Group(item.group.copy(conditions = left))
                    }
                }
            },
        )
        if (editing == id) editing = null
    }

    /** The first column no condition names yet; the first column when every one is named. */
    private fun freshField(): TableQueryField? {
        val named = draft.items.flatMap { item ->
            when (item) {
                is TableFilterItem.Condition -> listOf(item.condition.field)
                is TableFilterItem.Group -> item.group.conditions.map { it.field }
            }
        }.toSet()
        return pickable.firstOrNull { it.key !in named } ?: pickable.firstOrNull() ?: fields["id"]
    }

    /** The team's other tables, which a lookup can read. A failure is said beside the lookup. */
    suspend fun loadTables() {
        try {
            val list = session.tablesList(null)
            tables = list.tables.filter { it.id != tableId }
            lookupProblem = null
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (error: Exception) {
            tables = emptyList()
            lookupProblem = session.tablesFailure(error)
        }
    }

    /** The columns of one other table. */
    suspend fun loadColumns(table: String) {
        if (table in lookupColumns) return
        val id = tables.firstOrNull { it.key == table }?.id ?: return
        try {
            lookupColumns = lookupColumns + (table to session.tableDetail(id).columns)
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (error: Exception) {
            lookupProblem = session.tablesFailure(error)
        }
    }
}
