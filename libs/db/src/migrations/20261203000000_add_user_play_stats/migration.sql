-- CreateTable
CREATE TABLE "UserMapStats" (
    "timePlayed" BIGINT NOT NULL DEFAULT 0,
    "firstPlayed" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "userID" INTEGER NOT NULL,
    "mapID" INTEGER NOT NULL,

    CONSTRAINT "UserMapStats_pkey" PRIMARY KEY ("userID","mapID")
);

-- CreateTable
CREATE TABLE "UserTrackStats" (
    "gamemode" SMALLINT NOT NULL,
    "trackType" SMALLINT NOT NULL,
    "trackNum" SMALLINT NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "timePlayed" BIGINT NOT NULL DEFAULT 0,
    "completions" INTEGER NOT NULL DEFAULT 0,
    "firstCompletionDate" TIMESTAMP(3),
    "firstCompletionAttempts" INTEGER,
    "firstCompletionTimePlayed" BIGINT,
    "lastPlayed" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "userID" INTEGER NOT NULL,
    "mapID" INTEGER NOT NULL,

    CONSTRAINT "UserTrackStats_pkey" PRIMARY KEY ("userID","mapID","gamemode","trackType","trackNum")
);

-- CreateIndex
CREATE INDEX "UserMapStats_mapID_idx" ON "UserMapStats"("mapID");

-- CreateIndex
CREATE INDEX "UserTrackStats_mapID_gamemode_trackType_trackNum_idx" ON "UserTrackStats"("mapID", "gamemode", "trackType", "trackNum");

-- AddForeignKey
ALTER TABLE "UserMapStats" ADD CONSTRAINT "UserMapStats_userID_fkey" FOREIGN KEY ("userID") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UserMapStats" ADD CONSTRAINT "UserMapStats_mapID_fkey" FOREIGN KEY ("mapID") REFERENCES "MMap"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UserTrackStats" ADD CONSTRAINT "UserTrackStats_userID_fkey" FOREIGN KEY ("userID") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UserTrackStats" ADD CONSTRAINT "UserTrackStats_mapID_fkey" FOREIGN KEY ("mapID") REFERENCES "MMap"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Backfill completions for every track a user still has a run on (in any
-- style). The earliest PastRun is the closest thing we have to a first
-- completion date, falling back to the run itself for runs without one, and
-- the latest PB the closest to when they last played. Only PBs have PastRuns,
-- so completions are each separate PB submission (one per style, created
-- within a second of each other), at least 1. Attempts and time played weren't
-- tracked, so stay unset.
INSERT INTO "UserTrackStats" ("userID", "mapID", "gamemode", "trackType", "trackNum", "completions", "firstCompletionDate", "lastPlayed")
SELECT lr."userID", lr."mapID", lr."gamemode", lr."trackType", lr."trackNum",
    GREATEST(1, COUNT(DISTINCT date_trunc('second', pr."createdAt")))::int,
    COALESCE(MIN(pr."createdAt"), MIN(lr."createdAt")),
    GREATEST(MAX(pr."createdAt"), MAX(lr."createdAt"))
FROM "LeaderboardRun" lr
LEFT JOIN "PastRun" pr
    ON (pr."userID", pr."mapID", pr."gamemode", pr."trackType", pr."trackNum")
     = (lr."userID", lr."mapID", lr."gamemode", lr."trackType", lr."trackNum")
GROUP BY lr."userID", lr."mapID", lr."gamemode", lr."trackType", lr."trackNum";

-- Plays and completions are now derived from UserTrackStats. timePlayed was
-- only ever written by seeding, and is now milliseconds of run time.
UPDATE "MapStats" ms SET
    "plays" = COALESCE(x.plays, 0),
    "completions" = COALESCE(x.completions, 0),
    "uniqueCompletions" = COALESCE(x.unique, 0),
    "timePlayed" = 0
FROM "MapStats" m
LEFT JOIN (
    SELECT "mapID",
        COUNT(DISTINCT "userID")::int AS plays,
        COALESCE(SUM("completions") FILTER (WHERE "trackType" = 0), 0)::int AS completions,
        COUNT(DISTINCT "userID") FILTER (WHERE "trackType" = 0)::int AS unique
    FROM "UserTrackStats"
    GROUP BY "mapID"
) x ON x."mapID" = m."mapID"
WHERE ms."mapID" = m."mapID";
