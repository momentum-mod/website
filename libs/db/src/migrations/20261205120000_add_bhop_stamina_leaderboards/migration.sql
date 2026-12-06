-- Add leaderboards for the new BHOP_STAMINA gamemode (14)
-- For each distinct (mapID, trackType, trackNum) that already has any leaderboard,
-- create BHOP_STAMINA leaderboards (hidden by default) for all compatible styles:
--   BUFFERED_JUMP (11), SCROLL (12), _400VELBUFFERED (13), _400VELSCROLL (14)

DO $$
DECLARE
    leaderboard_record RECORD;
BEGIN
    FOR leaderboard_record IN
        SELECT DISTINCT "mapID", "trackType", "trackNum"
        FROM "Leaderboard"
    LOOP
        -- BUFFERED_JUMP (11)
        INSERT INTO "Leaderboard" ("mapID", "gamemode", "trackType", "trackNum", "style", "tier", "linear", "type", "tags")
        SELECT
            leaderboard_record."mapID",
            14,  -- BHOP_STAMINA
            leaderboard_record."trackType",
            leaderboard_record."trackNum",
            11,  -- BUFFERED_JUMP
            NULL,  -- tier
            NULL,  -- linear
            2,     -- LeaderboardType.HIDDEN
            ARRAY[]::smallint[]
        WHERE NOT EXISTS (
            SELECT 1 FROM "Leaderboard"
            WHERE "mapID" = leaderboard_record."mapID"
              AND "gamemode" = 14
              AND "trackType" = leaderboard_record."trackType"
              AND "trackNum" = leaderboard_record."trackNum"
              AND "style" = 11
        );

        -- SCROLL (12)
        INSERT INTO "Leaderboard" ("mapID", "gamemode", "trackType", "trackNum", "style", "tier", "linear", "type", "tags")
        SELECT
            leaderboard_record."mapID",
            14,  -- BHOP_STAMINA
            leaderboard_record."trackType",
            leaderboard_record."trackNum",
            12,  -- SCROLL
            NULL,  -- tier
            NULL,  -- linear
            2,     -- LeaderboardType.HIDDEN
            ARRAY[]::smallint[]
        WHERE NOT EXISTS (
            SELECT 1 FROM "Leaderboard"
            WHERE "mapID" = leaderboard_record."mapID"
              AND "gamemode" = 14
              AND "trackType" = leaderboard_record."trackType"
              AND "trackNum" = leaderboard_record."trackNum"
              AND "style" = 12
        );

        -- _400VELBUFFERED (13)
        INSERT INTO "Leaderboard" ("mapID", "gamemode", "trackType", "trackNum", "style", "tier", "linear", "type", "tags")
        SELECT
            leaderboard_record."mapID",
            14,  -- BHOP_STAMINA
            leaderboard_record."trackType",
            leaderboard_record."trackNum",
            13,  -- _400VELBUFFERED
            NULL,  -- tier
            NULL,  -- linear
            2,     -- LeaderboardType.HIDDEN
            ARRAY[]::smallint[]
        WHERE NOT EXISTS (
            SELECT 1 FROM "Leaderboard"
            WHERE "mapID" = leaderboard_record."mapID"
              AND "gamemode" = 14
              AND "trackType" = leaderboard_record."trackType"
              AND "trackNum" = leaderboard_record."trackNum"
              AND "style" = 13
        );

        -- _400VELSCROLL (14)
        INSERT INTO "Leaderboard" ("mapID", "gamemode", "trackType", "trackNum", "style", "tier", "linear", "type", "tags")
        SELECT
            leaderboard_record."mapID",
            14,  -- BHOP_STAMINA
            leaderboard_record."trackType",
            leaderboard_record."trackNum",
            14,  -- _400VELSCROLL
            NULL,  -- tier
            NULL,  -- linear
            2,     -- LeaderboardType.HIDDEN
            ARRAY[]::smallint[]
        WHERE NOT EXISTS (
            SELECT 1 FROM "Leaderboard"
            WHERE "mapID" = leaderboard_record."mapID"
              AND "gamemode" = 14
              AND "trackType" = leaderboard_record."trackType"
              AND "trackNum" = leaderboard_record."trackNum"
              AND "style" = 14
        );
    END LOOP;
END $$;
