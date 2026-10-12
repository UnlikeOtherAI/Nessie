-- Local inference moved to one host socket. Frames are relayed to the waiting
-- worker and never stored, so their table goes; the sealed receipt on the
-- attempt is the only durable capture. Two nullable stage stamps record when a
-- host claimed the attempt and when its first frame was relayed.
ALTER TABLE "local_inference_attempts"
  ADD COLUMN "leased_at" TIMESTAMP(3),
  ADD COLUMN "first_frame_at" TIMESTAMP(3);

DROP TABLE "local_inference_frames";
