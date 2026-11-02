-- Per-attempt proof survives transport admission reuse; false never becomes provider proof.
ALTER TABLE local_inference_attempts
  ADD COLUMN personal_transport_released_at TIMESTAMP(3),
  ADD COLUMN personal_provider_terminated_at TIMESTAMP(3);
