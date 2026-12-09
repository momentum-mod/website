-- Backwards (7) is no longer a leaderboard style.
DELETE FROM "Leaderboard"
WHERE "style" = 7;
