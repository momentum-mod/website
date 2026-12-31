/**
 * Weapons that a region's start state can list, by the class names the game
 * gives them.
 */
export const START_STATE_WEAPONS = [
  'weapon_momentum_pistol',
  'weapon_momentum_shotgun',
  'weapon_momentum_machinegun',
  'weapon_momentum_sniper',
  'weapon_momentum_grenade',
  'weapon_momentum_concgrenade',
  'weapon_momentum_knife',
  'weapon_momentum_rocketlauncher',
  'weapon_momentum_stickylauncher',
  'weapon_momentum_df_plasmagun',
  'weapon_momentum_df_rocketlauncher',
  'weapon_momentum_df_bfg',
  'weapon_momentum_df_grenadelauncher',
  'weapon_momentum_df_machinegun',
  'weapon_momentum_df_railgun',
  'weapon_momentum_df_lightninggun',
  'weapon_momentum_df_shotgun',
  'weapon_momentum_df_knife',
  'weapon_momentum_empty'
] as const;

export type StartStateWeapon = (typeof START_STATE_WEAPONS)[number];

/** Ammo types that a region's start state can give a count for. */
export const START_STATE_AMMO_TYPES = [
  'rockets',
  'stickybombs',
  'concs',
  'grenades',
  'bullets',
  'shells',
  'lightning',
  'rails',
  'cells',
  'bfg_rockets'
] as const;

export type StartStateAmmoType = (typeof START_STATE_AMMO_TYPES)[number];
