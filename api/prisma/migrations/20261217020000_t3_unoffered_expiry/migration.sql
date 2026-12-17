-- Legacy expired attempts have lost their offer evidence. Never infer that they were unoffered.
ALTER TABLE executor_t3_deliveries ADD COLUMN expired_unoffered BOOLEAN NOT NULL DEFAULT false,
  ADD CONSTRAINT t3_unoffered_expiry_only CHECK (NOT expired_unoffered OR state = 'expired');
