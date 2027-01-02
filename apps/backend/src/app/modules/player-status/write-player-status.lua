-- Replaces a user's status, and moves them between the index sets to match.
-- See PlayerStatusService for the data involved.
--
-- Returns 1 if the status was written, or 0 if the connection wasn't allowed to.
--
-- KEYS[1]: user key
-- ARGV: userID, connectionID, connectedAt (ms), ownership (see Ownership),
--       lobbyID (or ''), isMapLobby (1/0), mapID (or ''), gamemode (or ''),
--       expiresAt (ms), ttl (s), now (ms), lobbyMembersPrefix,
--       mapMembersPrefix, activeMapsPrefix, onMapPrefix
--
-- Clears the status if both lobbyID and mapID are ''.
--
-- Connections are ordered by connectedAt, then connectionID, as in
-- isNewerConnection.
--
-- Expired members are pruned from each index set it adds to. Readers already
-- ignore them, but a set that keeps being written to never expires as a whole,
-- so would otherwise hold every member that dropped out without a clean close.
--
-- The index keys are built inside the script rather than passed in KEYS, which
-- is fine on standalone Valkey but would need changing for Valkey Cluster.

local userKey = KEYS[1]
local userID, connectionID, connectedAt, ownership = ARGV[1], ARGV[2], ARGV[3], ARGV[4]
local lobbyID, isMapLobby, mapID, gamemode = ARGV[5], ARGV[6], ARGV[7], ARGV[8]
local expiresAt, ttl, now = ARGV[9], ARGV[10], ARGV[11]
local lobbyMembersPrefix, mapMembersPrefix = ARGV[12], ARGV[13]
local activeMapsPrefix, onMapPrefix = ARGV[14], ARGV[15]

-- Fields that aren't set come back as false
local old = redis.call('HMGET', userKey, 'connectionID', 'connectedAt', 'lobbyID', 'isMapLobby', 'mapID', 'gamemode')
local owner = old[1]

-- 1. Check the connection is allowed to write. It always is if it's the owner.
if owner ~= connectionID then
  if ownership == '1' then -- OWNED
    return 0
  end
  if owner then
    if ownership == '2' then -- OWNED_OR_NONE
      return 0
    end
    -- ANY, but never by a connection older than the owner
    local ownerAt = tonumber(old[2]) or 0
    if ownerAt > tonumber(connectedAt)
      or (ownerAt == tonumber(connectedAt) and owner > connectionID) then
      return 0
    end
  end
end

-- 2. Remove the user from every index their old status put them in. They're
-- added back below to any that still apply.
if old[3] then
  redis.call('ZREM', lobbyMembersPrefix .. old[3], userID)
end
if old[5] and old[6] then
  redis.call('ZREM', onMapPrefix .. old[6] .. ':' .. old[5], userID)
  if old[4] == '1' then
    redis.call('ZREM', mapMembersPrefix .. old[6] .. ':' .. old[5], userID)
  end
end

-- 3. Replace the user hash, deleting it first so that no old fields are left.
-- The owner is kept even when clearing, to fence off older connections.
redis.call('DEL', userKey)
redis.call('HSET', userKey, 'connectionID', connectionID, 'connectedAt', connectedAt)
if lobbyID == '' and mapID == '' then
  redis.call('EXPIRE', userKey, ttl)
  return 1
end

redis.call('HSET', userKey, 'isMapLobby', isMapLobby)
if lobbyID ~= '' then
  redis.call('HSET', userKey, 'lobbyID', lobbyID)
end
if mapID ~= '' then
  redis.call('HSET', userKey, 'mapID', mapID, 'gamemode', gamemode)
end
redis.call('EXPIRE', userKey, ttl)

-- 4. Add the user to the indexes for their new status. The TTL on each set is
-- for when nobody is left to write to it.
if lobbyID ~= '' then
  local membersKey = lobbyMembersPrefix .. lobbyID
  redis.call('ZADD', membersKey, expiresAt, userID)
  redis.call('ZREMRANGEBYSCORE', membersKey, '-inf', now)
  redis.call('EXPIRE', membersKey, ttl)
end

if mapID ~= '' then
  local onMapKey = onMapPrefix .. gamemode .. ':' .. mapID
  redis.call('ZADD', onMapKey, expiresAt, userID)
  redis.call('ZREMRANGEBYSCORE', onMapKey, '-inf', now)
  redis.call('EXPIRE', onMapKey, ttl)
end

if isMapLobby == '1' and mapID ~= '' then
  local mapKey = mapMembersPrefix .. gamemode .. ':' .. mapID
  redis.call('ZADD', mapKey, expiresAt, userID)
  redis.call('ZREMRANGEBYSCORE', mapKey, '-inf', now)
  redis.call('EXPIRE', mapKey, ttl)

  -- The members here are maps rather than users. A map lasts as long as its
  -- longest-lived player, so GT stops its expiry being brought forward. Step 2
  -- doesn't remove maps, as others may still be on them; they expire instead.
  local mapsKey = activeMapsPrefix .. gamemode
  redis.call('ZADD', mapsKey, 'GT', expiresAt, mapID)
  redis.call('ZREMRANGEBYSCORE', mapsKey, '-inf', now)
  redis.call('EXPIRE', mapsKey, ttl)
end

return 1
