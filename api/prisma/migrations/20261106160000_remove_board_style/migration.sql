-- All boards retain their tickets, columns and placements.
ALTER TABLE "boards" DROP COLUMN "style";
DROP TYPE "BoardStyle";
