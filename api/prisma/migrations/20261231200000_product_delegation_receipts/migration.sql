-- Request ids of calls another UnlikeOtherAI product signed for a person
-- (docs/standards/product-delegation.md). A signed call runs once across all
-- replicas; a row outlives its signature by a minute and is then removed.
CREATE TABLE product_delegation_receipts (
  product text NOT NULL,
  request_id_hash char(64) NOT NULL,
  expires_at timestamp(3) NOT NULL,
  CONSTRAINT product_delegation_receipts_pkey PRIMARY KEY (product, request_id_hash)
);

CREATE INDEX product_delegation_receipts_expires_at_idx ON product_delegation_receipts (expires_at);
