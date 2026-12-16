-- Keep the receipt even if the board is deleted, so a late retry cannot recreate it.
CREATE TABLE "board_creation_receipts" (
    "organization_id" UUID NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "team_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "credential_id" UUID NOT NULL,
    "key" UUID NOT NULL,
    "input_hash" CHAR(64) NOT NULL,
    "board_id" UUID NOT NULL,
    PRIMARY KEY ("organization_id", "team_id", "user_id", "credential_id", "key")
);
