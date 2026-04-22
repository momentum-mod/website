-- Add hidden leaderboards for the new BHOP_STAMINA gamemode (14) to every track
-- that already has a leaderboard, one per style:
--   BUFFERED_JUMP (11), SCROLL (12), _400VELBUFFERED (13), _400VELSCROLL (14)
-- Linearity comes from the map's zones, so it's taken from the track's existing leaderboards.

INSERT INTO "Leaderboard" ("mapID", "gamemode", "trackType", "trackNum", "style", "tier", "linear", "type", "tags")
SELECT
    track."mapID",
    14,    -- BHOP_STAMINA
    track."trackType",
    track."trackNum",
    style,
    NULL,  -- tier
    track."linear",
    2,     -- LeaderboardType.HIDDEN
    ARRAY[]::smallint[]
FROM (
    SELECT "mapID", "trackType", "trackNum", bool_or("linear") AS "linear"
    FROM "Leaderboard"
    GROUP BY "mapID", "trackType", "trackNum"
) AS track
CROSS JOIN unnest(ARRAY[11, 12, 13, 14]) AS style
ON CONFLICT ("mapID", "gamemode", "trackType", "trackNum", "style") DO NOTHING;
