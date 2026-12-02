-- AlterTable
ALTER TABLE "LeaderboardRun" ADD COLUMN     "country" CHAR(2);

-- AlterTable
ALTER TABLE "Profile" ADD COLUMN     "countryUpdatedAt" TIMESTAMP(3);

-- Backfill before creating the index, so the update doesn't also have to
-- maintain it
UPDATE "LeaderboardRun" r
SET "country" = u."country"
FROM "User" u
WHERE u."id" = r."userID" AND u."country" IS NOT NULL;

-- CreateIndex
CREATE INDEX "LeaderboardRun_mapID_gamemode_trackType_trackNum_style_coun_idx" ON "LeaderboardRun"("mapID", "gamemode", "trackType", "trackNum", "style", "country", "time" ASC, "createdAt" ASC) WHERE ("country" IS NOT NULL);

ANALYZE "LeaderboardRun";
