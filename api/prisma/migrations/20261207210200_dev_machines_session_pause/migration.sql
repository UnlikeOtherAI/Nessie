CREATE TABLE dev_session_pauses (
  executor_id UUID NOT NULL REFERENCES executors(id) ON DELETE CASCADE ON UPDATE CASCADE,
  session_id UUID NOT NULL,
  agent_id UUID NOT NULL,
  until TIMESTAMP(3),
  PRIMARY KEY (executor_id, session_id),
  FOREIGN KEY (executor_id, session_id) REFERENCES executor_host_sessions(executor_id, session_id) ON DELETE CASCADE
);
