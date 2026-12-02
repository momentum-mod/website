-- Same as getLeaderboardRunRank, ranked within a single country. Returns no
-- rows if the user's run isn't in that country.
-- @param {Int} $1:mapID Map ID
-- @param {Int} $2:gamemode Gamemode
-- @param {Int} $3:trackType Track Type
-- @param {Int} $4:trackNum Track Number
-- @param {Int} $5:style Style number
-- @param {String} $6:country ISO 3166-1 alpha-2 country code
-- @param {Int} $7:userID User ID to get the rank for
SELECT
    (
        SELECT
            COUNT(*)::int + 1
        FROM
            "LeaderboardRun" r2
        WHERE (r2."mapID", r2."gamemode", r2."trackType", r2."trackNum", r2."style", r2."country") = ($1, $2, $3, $4, $5, $6)
          AND (r2."time", r2."createdAt") < (r."time", r."createdAt")
    ) AS rank
FROM
    "LeaderboardRun" r
WHERE (r."mapID", r."gamemode", r."trackType", r."trackNum", r."style", r."country") = ($1, $2, $3, $4, $5, $6)
AND r."userID" = $7
