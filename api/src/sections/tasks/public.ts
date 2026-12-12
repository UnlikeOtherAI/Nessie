/**
 * Public cross-section facade for the `tasks` section.
 *
 * Every other API section and MCP tool that needs task, project, board,
 * iteration, label, comment, or attachment domain operations must import them
 * exclusively through this module. When `tasks` is extracted into its own
 * server, these functions become the typed inter-service client boundary.
 */
export {
  CreateProjectBodySchema,
  ProjectMemberRecordSchema,
  ProjectRecordSchema,
  UpdateProjectBodySchema,
  type CreateProjectBody,
  type ProjectMemberRecord,
} from './contracts/tasks-board.js'
export { createBoardRouteGate, type LoadedBoard, type LoadedBoardProject } from './routes/board-route-gate.js'
export { createTaskActivityGate, sendTaskActivityError } from './routes/task-activity-gate.js'
export {
  createIteration,
  deleteIteration,
  getProjectInsights,
  listIterations,
  updateIteration,
} from './services/iterations.js'
export {
  linkTaskAttachments,
  listTaskAttachments,
  removeTaskAttachment,
} from './services/task-attachments.js'
export {
  createTaskComment,
  createTaskCommentWriteBack,
  deleteTaskComment,
  listTaskComments,
  updateTaskComment,
} from './services/task-comments.js'
export {
  createBoardLabel,
  deleteBoardLabel,
  isTaskLabelError,
  listBoardLabels,
  listProjectLabels,
  setTaskLabels,
  taskActorFromContext,
  updateBoardLabel,
} from './services/task-labels.js'
export { mapTask, taskInclude } from './services/task-records.js'
export {
  archiveDoneTasks,
  assignTask,
  createHumanTask,
  describeTaskPlacement,
  getTask,
  getTaskDetail,
  isValidTransition,
  listAssignableUsers,
  listBoardTasksForUser,
  listTasks,
  moveTaskToColumn,
  projectTaskForViewer,
  searchTasksForUser,
  setTaskIteration,
  taskReadableBy,
  taskViewerOf,
  taskVisibilityWhere,
  transitionTask,
  updateTask,
  type TaskUpdateFields,
  type TaskVisibility,
} from './services/tasks.js'
