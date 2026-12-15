-- Add LOW_GRAVITY (10) style leaderboards for every existing BHOP (2) leaderboard,
-- copying the NORMAL (0) leaderboard's tier, linearity, type and tags.

INSERT INTO "Leaderboard" ("mapID", "gamemode", "trackType", "trackNum", "style", "tier", "linear", "type", "tags")
SELECT
    lb."mapID",
    lb."gamemode",
    lb."trackType",
    lb."trackNum",
    10 AS "style",
    lb."tier",
    lb."linear",
    lb."type",
    lb."tags"
FROM "Leaderboard" lb
WHERE lb."gamemode" = 2
  AND lb."style" = 0
ON CONFLICT ("mapID", "gamemode", "trackType", "trackNum", "style") DO NOTHING;
