-- @param {Int} $1:userID User ID to count completions of
-- @param {Int} $2:mapStatus Only count maps with this status
-- @param       $3:types Array of leaderboard types to include
-- @param       $4:styles Array of styles to include
SELECT
    lb."gamemode",
    lb."trackType",
    lb."type",
    lb."tier",
    COUNT(run."userID")::int AS "completed",
    COUNT(*)::int AS "total"
FROM
    "Leaderboard" lb
    JOIN "MMap" m ON m."id" = lb."mapID"
    LEFT JOIN "LeaderboardRun" run ON run."userID" = $1
        AND (run."mapID", run."gamemode", run."trackType", run."trackNum", run."style")
            = (lb."mapID", lb."gamemode", lb."trackType", lb."trackNum", lb."style")
WHERE m."status" = $2
  AND lb."type" = ANY($3::smallint[])
  AND lb."style" = ANY($4::smallint[])
GROUP BY
    lb."gamemode",
    lb."trackType",
    lb."type",
    lb."tier"
ORDER BY
    lb."gamemode",
    lb."trackType",
    lb."type",
    lb."tier";
