import {
  MAX_MAP_IMAGES,
  MAX_BSP_SIZE,
  MAX_DAILY_REPORTS,
  MAX_HOURLY_PLAYER_REPORTS,
  MAX_VMF_SIZE,
  MAX_REVIEW_LENGTH,
  MAX_TEST_INVITES,
  MIN_PUBLIC_TESTING_DURATION,
  MAX_CREDITS_EXCEPT_TESTERS,
  STEAM_APPIDS,
  JWT_GAME_EXPIRY_TIME,
  JWT_WEB_EXPIRY_TIME,
  JWT_REFRESH_EXPIRY_TIME,
  MAX_MAP_IMAGE_SIZE,
  PRE_SIGNED_URL_EXPIRE_TIME,
  Gamemode,
  RUN_VALIDATION_CLAIM_TIMEOUT,
  RUN_VALIDATION_MAX_ATTEMPTS,
  RunValidationMode
} from '@momentum/constants';
import * as Enum from '@momentum/enum';
import { ConfigInterface, Environment } from './config.interface';
import * as process from 'node:process';
import * as pino from 'pino';

export const ConfigFactory = (): ConfigInterface => {
  const env: Environment = process.env['NODE_ENV'] as Environment;
  const port: number = +(process.env['NEST_PORT'] || 3000);

  const isTest = env === Environment.TEST;

  return {
    env,
    port,
    domain: process.env['ROOT_DOMAIN'] || 'localhost',
    url: {
      backend: process.env['BACKEND_URL'] || `http://localhost:${port}`,
      frontend: process.env['FRONTEND_URL'] || 'http://localhost:4200',
      cdn: process.env['CDN_URL'] || 'http://localhost:9000/momtest', // Includes /bucket
      runCdn: process.env['RUN_CDN_URL'] || ''
    },
    appIDs: STEAM_APPIDS,
    jwt: {
      secret: process.env['JWT_SECRET'] || '',
      expTime: JWT_WEB_EXPIRY_TIME,
      gameExpTime: JWT_GAME_EXPIRY_TIME,
      refreshExpTime: JWT_REFRESH_EXPIRY_TIME
    },
    sessionSecret: process.env['SESSION_SECRET'] || '',
    steam: {
      webAPIKey: process.env['STEAM_WEB_API_KEY'] || "This won't work!!",
      webAPIUrl:
        process.env['STEAM_USE_PARTNER_URL'] === 'true'
          ? 'https://partner.steam-api.com'
          : 'https://api.steampowered.com',
      preventLimited: process.env['STEAM_PREVENT_LIMITED'] !== 'false',
      useSteamTicketLibrary:
        process.env['STEAM_USE_ENCRYPTED_TICKETS'] === 'true' || false,
      ticketsSecretKey: process.env['STEAM_TICKETS_SECRET'] ?? ''
    },
    storage: {
      endpointUrl: process.env['STORAGE_ENDPOINT_URL'] || '',
      region: process.env['STORAGE_REGION'] || '',
      bucketName: process.env['STORAGE_BUCKET_NAME'] || '',
      accessKeyID: process.env['STORAGE_ACCESS_KEY_ID'] || '',
      secretAccessKey: process.env['STORAGE_SECRET_ACCESS_KEY'] || ''
    },
    runStorage: {
      endpointUrl: process.env['RUN_STORAGE_ENDPOINT_URL'] || '',
      region: process.env['RUN_STORAGE_REGION'] || '',
      bucketName: process.env['RUN_STORAGE_BUCKET_NAME'] || '',
      accessKeyID: process.env['RUN_STORAGE_ACCESS_KEY_ID'] || '',
      secretAccessKey: process.env['RUN_STORAGE_SECRET_ACCESS_KEY'] || ''
    },
    runValidation: {
      mode: (process.env['RUN_VALIDATION_MODE'] ||
        RunValidationMode.OFF) as RunValidationMode,
      workerKey: process.env['RUN_VALIDATION_WORKER_KEY'] ?? '',
      claimTimeout: RUN_VALIDATION_CLAIM_TIMEOUT,
      maxAttempts: RUN_VALIDATION_MAX_ATTEMPTS
    },
    valkey: {
      port:
        process.env['VALKEY_PORT'] === '' ? 6379 : +process.env['VALKEY_PORT'],
      host: process.env['VALKEY_HOST'] || 'localhost',
      // Logical database index; E2E workers use one each to run in parallel.
      db: +(process.env['VALKEY_DB'] || 0)
    },
    limits: {
      dailyReports: MAX_DAILY_REPORTS,
      hourlyPlayerReports: MAX_HOURLY_PLAYER_REPORTS,
      mapImageUploads: MAX_MAP_IMAGES,
      // Keep low for tests, as we'll be generating buffers of slightly
      // above this size to test make file size validation
      bspSize: isTest ? 1e6 : MAX_BSP_SIZE,
      vmfSize: isTest ? 1e6 : MAX_VMF_SIZE,
      imageSize: isTest ? 1e6 : MAX_MAP_IMAGE_SIZE,
      reviewLength: MAX_REVIEW_LENGTH,
      testInvites: MAX_TEST_INVITES,
      minPublicTestingDuration: MIN_PUBLIC_TESTING_DURATION,
      maxCreditsExceptTesters: MAX_CREDITS_EXCEPT_TESTERS,
      preSignedUrlExpTime: PRE_SIGNED_URL_EXPIRE_TIME
    },
    discord: {
      token: isTest ? '' : (process.env['DISCORD_TOKEN'] ?? ''),
      guild: process.env['DISCORD_GUILD'] ?? '',
      contentApprovalChannel:
        process.env['DISCORD_CONTENT_APPROVAL_CHANNEL'] ?? '',
      reviewChannel: process.env['DISCORD_REVIEW_CHANNEL'] ?? '',
      statusChannels: Object.fromEntries(
        Enum.values(Gamemode).map((gm) => [
          gm,
          isTest
            ? ''
            : (process.env[`DISCORD_STATUS_CHANNEL_${Gamemode[gm]}`] ?? '')
        ])
      ) as Record<Gamemode, string>,
      unrankedNotifications:
        process.env['DISCORD_UNRANKED_NOTIFICATIONS'] === 'true',
      reportsWebhook: isTest
        ? ''
        : (process.env['DISCORD_REPORTS_WEBHOOK'] ?? '')
    },
    twitch: {
      clientId: process.env['TWITCH_CLIENT_ID'] ?? '',
      clientSecret: process.env['TWITCH_CLIENT_SECRET'] ?? '',
      streamsUpdateSchedule:
        process.env['TWITCH_STREAMS_UPDATE_SCHEDULE'] ?? '*/5 * * * *'
    },
    mapListUpdateSchedule:
      process.env['MAP_LIST_UPDATE_SCHEDULE'] ?? '* * * * *',
    sitemapMaxAge: process.env['SITEMAP_MAX_AGE'] ?? '600',
    logLevel: (process.env['LOG_LEVEL'] ??
      (isTest ? 'warn' : 'info')) as pino.LevelWithSilent
  };
};

// Export the actual Config object so DTOs can use it - we don't have any way
// for them to use Nest's ConfigModule
export const Config: ConfigInterface = ConfigFactory();
