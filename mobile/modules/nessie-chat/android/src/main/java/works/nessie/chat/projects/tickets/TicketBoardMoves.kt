package works.nessie.chat

import org.json.JSONObject

/** A step a ticket or an epic takes within its column. */
internal enum class TicketStep { Top, Up, Down, Bottom }

/** One write that puts a ticket somewhere on its board. */
internal data class TicketBoardMove(val path: String, val body: JSONObject) {
    companion object {
        private fun taskPath(id: String) = "/api/v1/tasks/${segment(id)}"

        /** Into another column, last in it. */
        fun column(taskId: String, columnId: String) =
            TicketBoardMove("${taskPath(taskId)}/move", JSONObject().put("columnId", columnId))

        private fun target(step: TicketStep, index: Int, size: Int): Int? = when (step) {
            TicketStep.Top -> 0.takeIf { index > 0 }
            TicketStep.Up -> (index - 1).takeIf { index > 0 }
            TicketStep.Down -> (index + 1).takeIf { index < size - 1 }
            TicketStep.Bottom -> (size - 1).takeIf { index < size - 1 }
        }

        /** A ticket in no epic: its place is counted in the whole column, hidden cards included. */
        fun ticket(
            task: JSONObject, step: TicketStep, items: List<TicketBoardItem>, model: TicketBoardModel,
        ): TicketBoardMove? {
            val index = items.indexOfFirst { it.id == task.id }.takeIf { it >= 0 } ?: return null
            val next = target(step, index, items.size) ?: return null
            val column = TicketBoardModel.column(task)
            val others = model.tasks.filter {
                !TicketBoardModel.isArchived(it) && TicketBoardModel.column(it) == column && it.id != task.id
            }
            val neighbour = items[next].taskIds.toSet()
            val position = if (next < index) others.indexOfFirst { it.id in neighbour }
            else others.indexOfLast { it.id in neighbour }.let { if (it < 0) it else it + 1 }
            if (position < 0) return null
            val body = JSONObject().put("columnId", column).put("position", position)
            return TicketBoardMove("${taskPath(task.id)}/move", body)
        }

        /** An epic among the rows of one column. */
        fun epic(epicId: String, step: TicketStep, columnId: String, items: List<TicketBoardItem>): TicketBoardMove? {
            val index = items.indexOfFirst { it.id == epicId }.takeIf { it >= 0 } ?: return null
            val next = target(step, index, items.size) ?: return null
            val before = items.map { it.id }.filter { it != epicId }.getOrNull(next)
            val body = JSONObject().put("columnId", columnId).put("beforeTaskId", before ?: JSONObject.NULL)
            return TicketBoardMove("${taskPath(epicId)}/epic-column-order", body)
        }

        /** A ticket among its epic's tickets. */
        fun child(task: JSONObject, step: TicketStep, group: TicketBoardItem.Epic): TicketBoardMove? {
            val index = group.children.indexOfFirst { it.id == task.id }.takeIf { it >= 0 } ?: return null
            val next = target(step, index, group.children.size) ?: return null
            val before = group.children.map { it.id }.filter { it != task.id }.getOrNull(next)
            return child(task.id, group.id, before)
        }

        fun child(taskId: String, epicId: String, before: String?): TicketBoardMove {
            val body = JSONObject().put("parentTaskId", epicId).put("beforeTaskId", before ?: JSONObject.NULL)
            return TicketBoardMove("${taskPath(taskId)}/group", body)
        }
    }
}
