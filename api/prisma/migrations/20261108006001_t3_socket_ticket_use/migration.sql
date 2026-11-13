-- CHECK treats NULL as satisfied. Make the socket-use requirement explicit;
-- the original immutable 06000 migration already constrains its non-null values.
ALTER TABLE executor_t3_credentials ADD CONSTRAINT t3_socket_use_required
  CHECK (kind <> 'socket' OR socket_use IS NOT NULL);
