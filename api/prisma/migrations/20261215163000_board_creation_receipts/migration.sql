-- Keep the receipt even if the board is deleted, so a late retry cannot recreate it.
CREATE TABLE "board_creation_receipts" (
    "key" UUID PRIMARY KEY,
    "input_hash" CHAR(64) NOT NULL,
    "board_id" UUID NOT NULL
);
