-- Product-only, exact finite frame receipts. Provider bytes stay service-held.
CREATE TABLE executor_t3_execution_frames (
  id CHAR(64) NOT NULL,
  reservation_id CHAR(64) NOT NULL,
  frame_receipt JSONB NOT NULL,
  frame_receipt_digest TEXT NOT NULL,
  payload TEXT NOT NULL,
  expires_at TIMESTAMP(3) NOT NULL,
  created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT executor_t3_execution_frames_pkey PRIMARY KEY (id),
  CONSTRAINT executor_t3_execution_frames_reservation_id_fkey FOREIGN KEY (reservation_id)
    REFERENCES executor_t3_execution_reservations(id) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT t3_execution_frame_id CHECK (id ~ '^[a-f0-9]{64}$'),
  CONSTRAINT t3_execution_frame_receipt_digest CHECK (frame_receipt_digest ~ '^sha256:[a-f0-9]{64}$')
);
CREATE INDEX t3_execution_frame_reservation_idx ON executor_t3_execution_frames(reservation_id);
CREATE FUNCTION preserve_t3_execution_frame() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF EXISTS (SELECT 1 FROM executor_t3_execution_reservations WHERE id = OLD.reservation_id) THEN
      RAISE EXCEPTION 'T3 frame receipt survives until its reservation is removed' USING ERRCODE = '23514';
    END IF;
    RETURN OLD;
  END IF;
  IF NEW IS DISTINCT FROM OLD THEN
    RAISE EXCEPTION 'T3 frame receipt and admission are immutable' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER t3_execution_frame_immutable BEFORE UPDATE OR DELETE ON executor_t3_execution_frames
  FOR EACH ROW EXECUTE FUNCTION preserve_t3_execution_frame();
