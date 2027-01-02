import { Gamemode, RunValidationMode } from '@momentum/constants';
import * as pino from 'pino';

export enum Environment {
  DEVELOPMENT = 'dev',
  PRODUCTION = 'prod',
  TEST = 'test'
}

export interface ConfigInterface {
  env: Environment;
  domain: string;
  url: {
    backend: string;
    frontend: string;
    cdn: string;
    runCdn: string;
  };
  port: number;
  appIDs: number[];
  jwt: {
    secret: string;
    expTime: string;
    gameExpTime: string;
    refreshExpTime: string;
  };
  steam: {
    webAPIKey: string;
    webAPIUrl: string;
    preventLimited: boolean;
    useSteamTicketLibrary: boolean;
    ticketsSecretKey: string;
  };
  sessionSecret: string;
  storage: {
    region: string;
    endpointUrl: string;
    bucketName: string;
    accessKeyID: string;
    secretAccessKey: string;
  };
  runStorage: {
    region: string;
    endpointUrl: string;
    bucketName: string;
    accessKeyID: string;
    secretAccessKey: string;
  };
  runValidation: {
    mode: RunValidationMode;
    /** Secret that validation workers send. Workers are refused when empty. */
    workerKey: string;
    claimTimeout: number;
    maxAttempts: number;
  };
  valkey: {
    port: number;
    host: string;
    db: number;
  };
  limits: {
    dailyReports: number;
    hourlyPlayerReports: number;
    mapImageUploads: number;
    bspSize: number;
    vmfSize: number;
    imageSize: number;
    reviewLength: number;
    testInvites: number;
    minPublicTestingDuration: number;
    maxCreditsExceptTesters: number;
    preSignedUrlExpTime: number;
  };
  discord: {
    token: string;
    guild: string;
    contentApprovalChannel: string;
    reviewChannel: string;
    statusChannels: Record<Gamemode, string>;
    unrankedNotifications: boolean;
    reportsWebhook: string;
  };
  twitch: {
    clientId: string;
    clientSecret: string;
    streamsUpdateSchedule: string;
  };
  mapListUpdateSchedule: string;
  sitemapMaxAge: string;
  logLevel: pino.LevelWithSilent;
}
