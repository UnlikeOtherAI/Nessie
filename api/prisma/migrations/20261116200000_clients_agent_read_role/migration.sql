-- An agent on a Clients channel that reads it and never answers, prepares or proposes.
ALTER TYPE "CommsAgentMode" ADD VALUE 'read' BEFORE 'on_request';
