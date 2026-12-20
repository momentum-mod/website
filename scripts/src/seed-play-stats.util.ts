import { PrismaClient } from '@momentum/db';

/**
 * Replace every player's play stats (UserTrackStats, UserMapStats, and
 * MapStats plays, completions and timePlayed) with made up ones derived from
 * the runs in the DB.
 * Players with a run on a track have completed it, and other players have
 * attempted it, more of them on harder tracks.
 *
 * @param seed Optional seed (-1 to 1) for Postgres' random(), to get the same
 *             stats from the same runs
 */
export async function seedPlayStats(prisma: PrismaClient, seed?: number) {
  await prisma.$transaction(
    async (tx) => {
      if (seed != null) await tx.$executeRawUnsafe(`SELECT setseed(${seed})`);

      await tx.$executeRawUnsafe('DELETE FROM "UserTrackStats"');
      await tx.$executeRawUnsafe('DELETE FROM "UserMapStats"');

      // Every track across styles, with its tier (stages use the main track's) and median PB
      await tx.$executeRawUnsafe(`
        CREATE TEMP TABLE seed_tracks ON COMMIT DROP AS
        SELECT
          l."mapID", l."gamemode", l."trackType", l."trackNum",
          GREATEST(1, COALESCE(MAX(l."tier"), (
            SELECT MAX(m."tier") FROM "Leaderboard" m
            WHERE m."mapID" = l."mapID" AND m."gamemode" = l."gamemode" AND m."trackType" = 0
          ), 3)) AS tier,
          COALESCE((
            SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY r."time")
            FROM "LeaderboardRun" r
            WHERE (r."mapID", r."gamemode", r."trackType", r."trackNum")
                = (l."mapID", l."gamemode", l."trackType", l."trackNum")
          ), CASE l."trackType" WHEN 0 THEN 90 WHEN 1 THEN 20 ELSE 30 END) AS median_time,
          (
            SELECT COUNT(DISTINCT r."userID") FROM "LeaderboardRun" r
            WHERE (r."mapID", r."gamemode", r."trackType", r."trackNum")
                = (l."mapID", l."gamemode", l."trackType", l."trackNum")
          ) AS completers
        FROM "Leaderboard" l
        GROUP BY l."mapID", l."gamemode", l."trackType", l."trackNum"
      `);

      // Players who've completed a track
      const completed = await tx.$executeRawUnsafe(`
        INSERT INTO "UserTrackStats" (
          "userID", "mapID", "gamemode", "trackType", "trackNum",
          "attempts", "timePlayed", "completions",
          "firstCompletionDate", "firstCompletionAttempts", "firstCompletionTimePlayed",
          "lastPlayed"
        )
        SELECT
          c."userID", c."mapID", c."gamemode", c."trackType", c."trackNum",
          v.fca + v.extra,
          round(v.first_time + (v.extra - (v.comp - 1)) * v.fail_ms + (v.comp - 1) * v.pb_ms * 1.05)::bigint,
          v.comp,
          c.first_date,
          v.fca,
          round(v.first_time)::bigint,
          GREATEST(c.last_date, c.last_date + random() * (now() - c.last_date) * 0.25)
        FROM (
          SELECT
            r."userID", r."mapID", r."gamemode", r."trackType", r."trackNum",
            MIN(r."time") AS pb,
            COALESCE((
              SELECT MIN(p."createdAt") FROM "PastRun" p
              WHERE (p."userID", p."mapID", p."gamemode", p."trackType", p."trackNum")
                  = (r."userID", r."mapID", r."gamemode", r."trackType", r."trackNum")
            ), MIN(r."createdAt")) AS first_date,
            GREATEST((
              SELECT MAX(p."createdAt") FROM "PastRun" p
              WHERE (p."userID", p."mapID", p."gamemode", p."trackType", p."trackNum")
                  = (r."userID", r."mapID", r."gamemode", r."trackType", r."trackNum")
            ), MAX(r."createdAt")) AS last_date
          FROM "LeaderboardRun" r
          GROUP BY r."userID", r."mapID", r."gamemode", r."trackType", r."trackNum"
        ) c
        JOIN seed_tracks t USING ("mapID", "gamemode", "trackType", "trackNum")
        CROSS JOIN LATERAL (
          SELECT
            a.*,
            1 + floor(power(random(), 3) * a.extra * 0.5)::int AS comp,
            (a.fca - 1) * a.fail_ms + a.pb_ms * 1.1 AS first_time
          FROM (
            SELECT
              1 + floor(power(random(), 2) * 8 * power(t.tier, 1.4))::int AS fca,
              floor(power(random(), 2) * 6 * power(t.tier, 1.2))::int AS extra,
              c.pb * 1000 AS pb_ms,
              c.pb * 1000 * (0.2 + 0.4 * random()) AS fail_ms
          ) a
        ) v
      `);

      // Players who've tried a track but never completed it
      const userCount = await tx.user.count({
        where: { steamID: { not: null } }
      });
      const attempted = await tx.$executeRawUnsafe(`
        INSERT INTO "UserTrackStats" (
          "userID", "mapID", "gamemode", "trackType", "trackNum", "attempts", "timePlayed",
          "lastPlayed"
        )
        SELECT
          u.id, t."mapID", t."gamemode", t."trackType", t."trackNum",
          v.attempts, round(v.attempts * v.fail_ms)::bigint,
          now() - random() * interval '180 days'
        FROM seed_tracks t
        JOIN LATERAL (
          SELECT u.id FROM "User" u
          WHERE u."steamID" IS NOT NULL
            AND NOT EXISTS (
              SELECT 1 FROM "UserTrackStats" s
              WHERE (s."userID", s."mapID", s."gamemode", s."trackType", s."trackNum")
                  = (u.id, t."mapID", t."gamemode", t."trackType", t."trackNum")
            )
            AND CASE
              WHEN t."trackType" = 0 THEN
                random() < LEAST(0.9, (t.completers * (0.3 + 0.2 * t.tier) + 2) / ${Math.max(userCount, 1)})
              ELSE
                random() < LEAST(0.9, 0.1 + 0.07 * t.tier)
                AND EXISTS (
                  SELECT 1 FROM "UserTrackStats" s
                  WHERE s."userID" = u.id AND s."mapID" = t."mapID" AND s."gamemode" = t."gamemode"
                )
            END
        ) u ON true
        CROSS JOIN LATERAL (
          SELECT
            1 + floor(power(random(), 2) * 5 * power(t.tier, 1.3))::int AS attempts,
            t.median_time * 1000 * (0.1 + 0.35 * random()) AS fail_ms
        ) v
      `);

      const maps = await tx.$executeRawUnsafe(`
        INSERT INTO "UserMapStats" ("userID", "mapID", "timePlayed", "firstPlayed")
        SELECT
          g."userID", g."mapID", g.time,
          LEAST(g.first_completion, g.first_last_played) - random() * interval '14 days'
        FROM (
          SELECT
            s."userID", s."mapID",
            round(SUM(CASE WHEN s."trackType" = 1 THEN s."timePlayed" * 0.25 ELSE s."timePlayed" END))::bigint AS time,
            MIN(s."firstCompletionDate") AS first_completion,
            MIN(s."lastPlayed") AS first_last_played
          FROM "UserTrackStats" s
          GROUP BY s."userID", s."mapID"
        ) g
      `);

      await tx.$executeRawUnsafe(`
        UPDATE "MapStats" ms SET
          "plays" = COALESCE(t.plays, 0),
          "completions" = COALESCE(t.completions, 0),
          "uniqueCompletions" = COALESCE(t.unique, 0),
          "timePlayed" = x.time
        FROM (
          SELECT m.id, COALESCE(SUM(u."timePlayed"), 0)::bigint AS time
          FROM "MMap" m LEFT JOIN "UserMapStats" u ON u."mapID" = m.id
          GROUP BY m.id
        ) x
        LEFT JOIN (
          SELECT "mapID",
            COUNT(DISTINCT "userID")::int AS plays,
            SUM("completions") FILTER (WHERE "trackType" = 0)::int AS completions,
            COUNT(DISTINCT "userID") FILTER (WHERE "trackType" = 0 AND "firstCompletionDate" IS NOT NULL)::int AS unique
          FROM "UserTrackStats"
          GROUP BY "mapID"
        ) t ON t."mapID" = x.id
        WHERE ms."mapID" = x.id
      `);

      console.log(
        `Seeded play stats: ${completed} completed tracks, ${attempted} attempted ` +
          `but uncompleted tracks, ${maps} players' map times`
      );
    },
    { timeout: 10 * 60 * 1000 }
  );
}
