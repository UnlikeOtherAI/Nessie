import {
  GOOGLE_DOCS_APPEND_TOOL_ID,
  GOOGLE_DOCS_CREATE_TOOL_ID,
  GOOGLE_DOCS_READ_TOOL_ID,
  GOOGLE_DRIVE_FILE_INFO_TOOL_ID,
  GOOGLE_DRIVE_FILE_READ_TOOL_ID,
  GOOGLE_DRIVE_FILE_SAVE_TOOL_ID,
  GOOGLE_DRIVE_SEARCH_TOOL_ID,
  GOOGLE_SHEETS_APPEND_TOOL_ID,
  GOOGLE_SHEETS_READ_TOOL_ID,
  GOOGLE_SHEETS_UPDATE_TOOL_ID,
  GOOGLE_SLIDES_READ_TOOL_ID,
} from '@nessie/runtime'

import type { BuiltinToolRuntimeContext, ToolExecutionResult } from '../tool-types.js'
import {
  runGoogleDocsAppendTool,
  runGoogleDocsCreateTool,
  runGoogleDocsReadTool,
  runGoogleSlidesReadTool,
} from './google-docs-tools.js'
import {
  runGoogleDriveFileInfoTool,
  runGoogleDriveFileReadTool,
  runGoogleDriveFileSaveTool,
  runGoogleDriveSearchTool,
} from './google-drive-tools.js'
import {
  runGoogleSheetsAppendTool,
  runGoogleSheetsReadTool,
  runGoogleSheetsUpdateTool,
} from './google-sheets-tools.js'

/** The Google Drive, Docs, Sheets and Slides tools, dispatched by table from `tools.ts`. */
export const GOOGLE_FILE_TOOL_RUNNERS: Readonly<Record<string,
  (context: BuiltinToolRuntimeContext, args: Record<string, unknown>) => Promise<ToolExecutionResult>>> = {
  [GOOGLE_DRIVE_SEARCH_TOOL_ID]: (context, args) => runGoogleDriveSearchTool(context, args),
  [GOOGLE_DRIVE_FILE_INFO_TOOL_ID]: (context, args) => runGoogleDriveFileInfoTool(context, args),
  [GOOGLE_DRIVE_FILE_READ_TOOL_ID]: (context, args) => runGoogleDriveFileReadTool(context, args),
  [GOOGLE_DRIVE_FILE_SAVE_TOOL_ID]: (context, args) => runGoogleDriveFileSaveTool(context, args),
  [GOOGLE_DOCS_READ_TOOL_ID]: (context, args) => runGoogleDocsReadTool(context, args),
  [GOOGLE_DOCS_CREATE_TOOL_ID]: (context, args) => runGoogleDocsCreateTool(context, args),
  [GOOGLE_DOCS_APPEND_TOOL_ID]: (context, args) => runGoogleDocsAppendTool(context, args),
  [GOOGLE_SHEETS_READ_TOOL_ID]: (context, args) => runGoogleSheetsReadTool(context, args),
  [GOOGLE_SHEETS_APPEND_TOOL_ID]: (context, args) => runGoogleSheetsAppendTool(context, args),
  [GOOGLE_SHEETS_UPDATE_TOOL_ID]: (context, args) => runGoogleSheetsUpdateTool(context, args),
  [GOOGLE_SLIDES_READ_TOOL_ID]: (context, args) => runGoogleSlidesReadTool(context, args),
}
