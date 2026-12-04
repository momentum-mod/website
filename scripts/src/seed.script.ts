/**
 * Script for seeding the DB with faker.js data, useful for frontend developers.
 *
 * This script is my evil little JS monster, and I love it very much.
 */

import { createHash, randomUUID } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import zlib from 'node:zlib';
import {
  MapSubmissionDateCreateWithoutSubmissionInput,
  PrismaClient,
  User
} from '@momentum/db';
import { faker } from '@faker-js/faker';
import {
  DeleteObjectsCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client
} from '@aws-sdk/client-s3';
import Valkey from 'iovalkey';
import {
  ActivityType,
  Ban,
  ChatBanType,
  MapStatuses,
  Gamemode,
  LeaderboardType,
  MapCreditType,
  mapReviewAssetPath,
  MapStatus,
  MapSubmissionType,
  MAX_BIO_LENGTH,
  ReportCategory,
  ReportType,
  Role,
  TrackType,
  FlatMapList,
  mapListPath,
  mapListDir,
  imgSmallPath,
  imgMediumPath,
  imgLargePath,
  AdminActivityType,
  imgXlPath,
  GamemodeInfo,
  bspPath,
  steamAvatarUrl,
  MapTags,
  NotificationType,
  MapTestInviteState,
  GamemodeStyles
} from '@momentum/constants';
import * as Bitflags from '@momentum/bitflags';
import * as Random from '@momentum/random';
import * as Zone from '@momentum/formats/zone';
import * as Enum from '@momentum/enum';
import { arrayFrom, parallel, promiseAllSync } from '@momentum/util-fn';
import { COS_XP_PARAMS, XpSystems } from '@momentum/xp-systems';
import axios from 'axios';
import sharp from 'sharp';
import { v4 as uuidv4 } from 'uuid';
import { prismaWrapper } from './prisma-wrapper.util';
import { nuke } from './reset.util';
import { seedPlayStats } from './seed-play-stats.util';

//#region Configuration
// Can be overridden with --key=N or --key=N-M
const defaultVars = {
  imageFetches: { min: 25, max: 25 },
  users: { min: 100, max: 100 },
  maps: { min: 50, max: 50 },
  adminActivities: { min: 30, max: 50 },
  usersThatSubmitMaps: { min: 15, max: 20 },
  credits: { min: 2, max: 20 },
  images: { min: 1, max: 5 },
  modesPerLeaderboard: { min: 1, max: 3 },
  reviewsPerMap: { min: 0, max: 10 },
  imagesPerReview: { min: 1, max: 5 }, // 80% chance for no images
  commentsPerReview: { min: 0, max: 5 },
  submissionPlaceholders: { min: 0, max: 2 },
  submissionVersions: { min: 1, max: 5 },
  runsPerLeaderboard: { min: 1, max: 50 },
  pastRunsPerLeaderboard: { min: 1, max: 25 },
  userReports: { min: 50, max: 50 },
  userFollows: { min: 50, max: 50 },
  mapReportChance: { min: 0.005, max: 0.005 },
  mapFollowChance: { min: 0.05, max: 0.05 },
  mapFavoriteChance: { min: 0.05, max: 0.05 }
};

const weights = {
  mapStatusWeights: [
    [MapStatus.APPROVED, 1],
    [MapStatus.PUBLIC_TESTING, 0.2],
    [MapStatus.DISABLED, 0.2],
    [MapStatus.CONTENT_APPROVAL, 0.2],
    [MapStatus.PRIVATE_TESTING, 0.2],
    [MapStatus.FINAL_APPROVAL, 0.2]
  ] as [MapStatus, number][],
  submissionGraphWeights: {
    [MapStatus.PRIVATE_TESTING]: [
      [null, 0.3],
      [MapStatus.CONTENT_APPROVAL, 1],
      [MapStatus.DISABLED, 0.05]
    ],
    [MapStatus.CONTENT_APPROVAL]: [
      [null, 0.3],
      [MapStatus.PRIVATE_TESTING, 0.2],
      [MapStatus.PUBLIC_TESTING, 1],
      [MapStatus.FINAL_APPROVAL, 0.2],
      [MapStatus.DISABLED, 0.1]
    ],
    [MapStatus.PUBLIC_TESTING]: [
      [null, 0.3],
      [MapStatus.CONTENT_APPROVAL, 0.15],
      [MapStatus.FINAL_APPROVAL, 1],
      [MapStatus.DISABLED, 0.1]
    ],
    [MapStatus.FINAL_APPROVAL]: [
      [null, 0.3],
      [MapStatus.APPROVED, 1],
      [MapStatus.PUBLIC_TESTING, 0.2],
      [MapStatus.DISABLED, 0.1]
    ],
    [MapStatus.APPROVED]: [
      [null, 1],
      [MapStatus.DISABLED, 0.2]
    ],
    [MapStatus.DISABLED]: [
      [null, 1],
      [MapStatus.APPROVED, 0.5],
      [MapStatus.PRIVATE_TESTING, 0.5],
      [MapStatus.CONTENT_APPROVAL, 0.5],
      [MapStatus.PUBLIC_TESTING, 0.5],
      [MapStatus.FINAL_APPROVAL, 0.5]
    ]
  } as Record<MapStatus, [null | MapStatus, number][]>
};

//#endregion

//#region Utils

const randRange = ({ min, max }: { min: number; max: number }) =>
  Random.int(max, min);

// Ranks break time ties by createdAt, so runs on one leaderboard need distinct
// dates
const distinctPastDates = (count: number): Date[] => {
  const dates = new Set<number>();
  while (dates.size < count) dates.add(Random.pastDateInYears().getTime());
  return [...dates].map((ms) => new Date(ms));
};

const xpSystems = new XpSystems();
const randomLevelAndXp = () => {
  const level = Random.int(1, COS_XP_PARAMS.levels.maxLevels - 1);
  return {
    level,
    cosXP:
      xpSystems.getCosmeticXpForLevel(level) +
      Random.int(0, xpSystems.getCosmeticXpInLevel(level))
  };
};

//#endregion

//#region Setup
prismaWrapper(async (prisma: PrismaClient) => {
  const args = new Set(process.argv.slice(1));

  const vars = Object.fromEntries(
    Object.entries(defaultVars).map(([varName, defaults]) => {
      const arg = [...args].find(
        (a) => new RegExp(`--${varName}=`).exec(a)?.[0]
      );
      if (!arg) return [varName, defaults];
      const [minOrBoth, max] = arg.split('=')[1].split('-').map(Number);
      return [
        varName,
        max ? { min: minOrBoth, max } : { min: minOrBoth, max: minOrBoth }
      ];
    })
  );

  if (args.has('-h') || args.has('--help')) {
    console.log(
      'usage: seed.js [-h] [--reset] [--dump-map-list]\n\t' +
        Object.keys(defaultVars)
          .map((v) => `--${v}=N (or N-M for min-max)`)
          .join('\n\t')
    );

    return;
  }

  const dir = path.join(__dirname, '../../scripts/assets');
  // Real maps with their real zones, so seeded maps can be loaded in-game with
  // valid tracks. The first few maps get these names (approved, in that
  // gamemode) so they match local copies of the maps; every other map uses the
  // first one's BSP and zones. surf_lt_omnific and surf_classics have lots of
  // tracks, handy for testing UI with many stages/bonuses; bhop_eazy is linear;
  // test_timer_zones is small, so quick to complete runs on.
  const realMaps = (
    [
      ['surf_fruits', Gamemode.SURF],
      ['surf_lt_omnific', Gamemode.SURF],
      ['surf_classics', Gamemode.SURF],
      ['bhop_eazy', Gamemode.BHOP],
      // No prefix, so the game uses mom_gamemode_fallback, Surf by default
      ['test_timer_zones', Gamemode.SURF]
    ] as const
  ).map(([name, gamemode]) => {
    const bsp = readFileSync(path.join(dir, `${name}.bsp`));
    const zones = readFileSync(path.join(dir, `${name}.json`), 'utf8');
    return {
      name,
      gamemode,
      bsp,
      bspHash: createHash('sha1').update(bsp).digest('hex'),
      zones,
      zoneHash: createHash('sha1').update(zones).digest('hex')
    };
  });

  let imageBuffers: Array<{
    small: Buffer;
    medium: Buffer;
    large: Buffer;
    xl: Buffer;
  }>;

  const s3EndpointUrl = process.env['STORAGE_ENDPOINT_URL'];
  const s3BucketName = process.env['STORAGE_BUCKET_NAME'];
  const cdnUrl = process.env['CDN_URL'] || `${s3EndpointUrl}/${s3BucketName}`;
  const s3Url = (str: string) => `${cdnUrl}/${str}`;

  const s3 = new S3Client({
    region: process.env['STORAGE_REGION'],
    endpoint: s3EndpointUrl,
    credentials: {
      accessKeyId: process.env['STORAGE_ACCESS_KEY_ID'],
      secretAccessKey: process.env['STORAGE_SECRET_ACCESS_KEY']
    },
    forcePathStyle: true
  });

  const valkeyPort =
    process.env['VALKEY_PORT'] === '' ? 6379 : +process.env['VALKEY_PORT'];
  const valkeyHost = process.env['VALKEY_HOST'] || 'localhost';
  const valkeyDB = +(process.env['VALKEY_DB'] || 0);
  const valkey =
    valkeyPort === 0
      ? new Valkey({ path: valkeyHost, db: valkeyDB })
      : new Valkey({ port: valkeyPort, host: valkeyHost, db: valkeyDB });

  if (args.has('--reset')) {
    console.log('Resetting DB');
    await nuke(prisma);
    // Valkey state refers to the rows just deleted
    await valkey.flushdb();
  }

  //#endregion

  //#region Make me admin

  // Before the users are seeded so dev users exist when interactions and runs
  // are created, and get some of their own.
  const devUsers = await Promise.all(
    (process.env['ADMIN_STEAM_ID64S'] || '')
      .split(',')
      .filter(Boolean)
      .map(async (steamID, i) => {
        console.log(`Making user ${steamID} an admin`);
        return prisma.user.upsert({
          where: {
            steamID: BigInt(steamID)
          },
          update: {
            roles: Role.ADMIN
          },
          create: {
            steamID: BigInt(steamID),
            roles: Role.ADMIN,
            alias: `Admin User ${i + 1}`,
            profile: { create: {} },
            userStats: {
              create: randomLevelAndXp()
            }
          }
        });
      })
  );

  const devUserIDs = new Set(devUsers.map(({ id }) => id));

  //#endregion

  //#region Users

  console.log('Creating users');
  const usersToCreate = randRange(vars.users);
  await parallel(
    promiseAllSync(
      arrayFrom(
        usersToCreate,
        () => () =>
          prisma.user.create({
            data: {
              steamID: Random.int(1000000000, 99999999999),
              alias: faker.internet.username(),
              avatar: '0227a240393e6d62f539ee7b306dd048b0830eeb',
              country: faker.location.countryCode(),
              roles: Bitflags.join(
                Random.chance(0.1) ? Role.VERIFIED : 0,
                Random.chance(0.1) ? Role.PLACEHOLDER : 0,
                Random.chance(0.1) ? Role.ADMIN : 0,
                Random.chance(0.1) ? Role.MODERATOR : 0
              ),
              bans: Bitflags.join(
                Random.chance(0.1) ? Ban.BIO : 0,
                Random.chance(0.1) ? Ban.AVATAR : 0,
                Random.chance(0.1) ? Ban.LEADERBOARDS : 0,
                Random.chance(0.1) ? Ban.ALIAS : 0
              ),
              profile: {
                create: {
                  bio: faker.lorem
                    .paragraphs({ min: 1, max: 2 })
                    .slice(0, MAX_BIO_LENGTH)
                }
              },
              userStats: {
                create: {
                  totalJumps: Random.int(10000),
                  totalStrafes: Random.int(10000),
                  mapsCompleted: Random.int(10000),
                  runsSubmitted: Random.int(10000),
                  ...randomLevelAndXp()
                }
              }
            }
          })
      )
    ),

    async () => {
      // In order of preference; these services go down occasionally
      const imageSources = [
        'https://picsum.photos/2560/1440',
        // Caps each side at 1000px
        'https://placedog.net/1000/563?random'
      ];
      const numImages = randRange(vars.imageFetches);

      for (const source of imageSources) {
        try {
          imageBuffers = await fetchImages(source, numImages);
          console.log(`Fetched map images from ${source}`);
          return;
        } catch (error) {
          console.warn(
            `Failed to fetch map images from ${source}: ${error.message}`
          );
        }
      }

      throw new Error(
        'Failed to fetch placeholder map images from any source, add another to imageSources.'
      );
    }
  );

  async function fetchImages(source: string, count: number) {
    return Promise.all(
      arrayFrom(count, () =>
        axios
          .get(source, { responseType: 'arraybuffer', timeout: 20_000 })
          .then(async (res) => ({
            small: await sharp(res.data)
              .resize(480, 360, { fit: 'inside' })
              .jpeg({ mozjpeg: true, quality: 90 })
              .toBuffer(),
            medium: await sharp(res.data)
              .resize(1280, 720, { fit: 'inside' })
              .jpeg({ mozjpeg: true, quality: 90 })
              .toBuffer(),
            large: await sharp(res.data)
              .resize(1920, 1080, { fit: 'inside' })
              .jpeg({ mozjpeg: true, quality: 90 })
              .toBuffer(),
            xl: await sharp(res.data)
              .resize(2560, 1440, { fit: 'inside' })
              .jpeg({ mozjpeg: true, quality: 90 })
              .toBuffer()
          }))
      )
    );
  }

  const users = Random.shuffle(
    await prisma.user.findMany({ include: { profile: true } })
  );
  const userIDs = users.map(({ id }) => id);

  //#region Interactions

  console.log('Creating user interactions');

  await Promise.all(
    Random.uniquePairs(userIDs, randRange(vars.userFollows)).flatMap(
      ([id1, id2]) =>
        prisma.follow
          .create({
            data: {
              followeeID: id1,
              followedID: id2,
              notifyOn: Random.int(0, 127),
              ...Random.createdUpdatedDates()
            }
          })
          .catch(() => {})
    )
  );

  await promiseAllSync(
    Random.uniquePairs(userIDs, randRange(vars.userFollows)).flatMap(
      ([id1, id2]) =>
        () =>
          prisma.follow
            .create({
              data: {
                followeeID: id1,
                followedID: id2,
                notifyOn: Random.int(0, 127),
                ...Random.createdUpdatedDates()
              }
            })
            .catch(() => {})
    )
  );

  await promiseAllSync(
    Random.uniquePairs(userIDs, randRange(vars.userReports)).flatMap(
      ([id1, id2]) =>
        () =>
          (async () => {
            const type = Random.chance()
              ? ReportType.PLAYER_REPORT
              : ReportType.USER_PROFILE_REPORT;
            const resolved = faker.datatype.boolean();
            const resolverID = Random.element(
              userIDs.filter((u) => u !== id1 && u !== id2)
            );
            const dates = Random.createdUpdatedDates();

            const report = await prisma.report.create({
              data: {
                type,
                data: id2,
                category: Random.enumValue(ReportCategory),
                message: faker.lorem.paragraph(),
                resolved,
                resolutionMessage: faker.lorem.sentence(),
                submitterID: id1,
                resolverID,
                ...dates
              }
            });

            // Chat/voice bans are only ever issued as a side effect of
            // resolving a player report.
            if (
              type === ReportType.PLAYER_REPORT &&
              resolved &&
              Random.chance(0.5)
            ) {
              await prisma.chatBan.create({
                data: {
                  type: Random.enumValue(ChatBanType),
                  expiresAt: Random.chance(0.7)
                    ? Random.date(
                        Date.now(),
                        Date.now() + 1000 * 60 * 60 * 24 * 60
                      )
                    : null,
                  reason: faker.lorem.sentence(),
                  targetID: id2,
                  issuerID: resolverID,
                  reportID: report.id,
                  createdAt: dates.updatedAt,
                  updatedAt: dates.updatedAt
                }
              });
            }
          })().catch(() => {})
    )
  );

  //#endregion

  //#endregion

  //#region Maps

  const potentialMappers = Random.shuffle(
    await prisma.user.findMany({
      select: { id: true },
      take: randRange(vars.usersThatSubmitMaps)
    })
  );

  const mapsToCreate = randRange(vars.maps);
  const usedNames = await prisma.mMap
    .findMany()
    .then((maps) => (maps ?? []).map(({ name }) => name));
  const prefixes = [
    ...new Set(GamemodeInfo.values().map(({ prefix }) => prefix))
  ];
  try {
    for (let i = 0; i < mapsToCreate; i++) {
      console.log(`Adding map (${i + 1}/${mapsToCreate})`);
      console.time('Added map');
      const namedMap =
        i < realMaps.length && !usedNames.includes(realMaps[i].name)
          ? realMaps[i]
          : undefined;
      const isNamedMap = namedMap !== undefined;
      const realMap = namedMap ?? realMaps[0];
      // Make sure name always <= 32 chars (16 + 11 + 5 = 32)
      let name =
        faker.lorem.word({ length: { min: 3, max: 16 } }) +
        faker.lorem.word({ length: { min: 3, max: 11 } });
      // Most maps have a gamemode prefix, some don't, want to be able to test
      // with both.
      const prefix = Random.element(prefixes);
      if (isNamedMap) {
        name = namedMap.name;
      } else if (Random.chance(0.75)) {
        name = `${prefix}_${name}`;
      }

      // This is so unlikely to happen, but if we ever get a duplicate name,
      // just scramble some chars until we get a unique one.
      while (usedNames.includes(name)) {
        const idx = Random.int(0, 27);
        name = name.slice(0, idx) + Random.char() + name.slice(idx + 1);
      }

      usedNames.push(name);

      const submissionsDates = () => {
        const dates: MapSubmissionDateCreateWithoutSubmissionInput[] = [];

        let currStatus: MapStatus = Random.chance()
          ? MapStatus.PRIVATE_TESTING
          : MapStatus.CONTENT_APPROVAL;
        let currDate = Random.pastDateSince(1e6);

        while (currStatus !== null) {
          dates.push({
            status: currStatus,
            date: currDate,
            user: { connect: { id: Random.element(userIDs) } }
          });

          currDate = new Date(
            currDate.getTime() + Random.int(1000 * 60 * 60 * 24 * 30) // Monf
          );
          currStatus = Random.weighted(
            weights.submissionGraphWeights[currStatus]
          );
        }

        return dates;
      };

      const versions = arrayFrom(randRange(vars.submissionVersions), (i) => {
        return {
          versionNum: i + 1,
          // Has to be submitterID; connect is not supported by createMany.
          submitterID: Random.element(userIDs),
          bspHash: realMap.bspHash,
          bspDownloadId: randomUUID(),
          vmfDownloadId: null, // Could add a VMF if we really want but leaving for now
          zones: realMap.zones,
          zoneHash: realMap.zoneHash,
          changelog: faker.lorem.paragraphs({ min: 1, max: 10 })
        };
      });

      const status = isNamedMap
        ? MapStatus.APPROVED
        : Random.weighted(weights.mapStatusWeights);
      const inSubmission = MapStatuses.IN_SUBMISSION.includes(status);

      //#region Leaderboards, suggestions, etc...

      const zones = JSON.parse(realMap.zones);
      const numModes = isNamedMap ? 1 : randRange(vars.modesPerLeaderboard);
      const modesSet = new Set<Gamemode>(isNamedMap ? [namedMap.gamemode] : []);
      while (modesSet.size < numModes) {
        modesSet.add(Random.enumValue(Gamemode));
      }
      const modes = modesSet.values().toArray();

      // Keep main track and stage ranked-ness synced up. The real maps are
      // always ranked, bonuses included.
      const rankedMainTracks = new Map(
        modes.map((m) => [
          m,
          isNamedMap || Random.chance()
            ? LeaderboardType.RANKED
            : LeaderboardType.UNRANKED
        ])
      );

      const leaderboards = modes.flatMap((m) =>
        [
          {
            trackType: TrackType.MAIN,
            trackNum: 1
          },
          ...arrayFrom(
            Zone.isLinearMainTrack(zones)
              ? 0
              : zones.tracks.main.zones.segments.length,
            (i) => ({
              trackType: TrackType.STAGE,
              trackNum: i + 1
            })
          ),
          ...arrayFrom(zones.tracks.bonuses?.length ?? 0, (i) => ({
            trackType: TrackType.BONUS,
            trackNum: i + 1
          }))
        ].flatMap(({ trackType, trackNum }) =>
          [...GamemodeStyles.get(m)].map((style) => {
            const leaderboard = {
              trackType,
              trackNum,
              gamemode: m,
              style,
              linear:
                trackType === TrackType.MAIN
                  ? Zone.isLinearMainTrack(zones)
                  : undefined,
              tier:
                trackType !== TrackType.STAGE && !inSubmission
                  ? Random.int(10, 1)
                  : undefined,
              type: inSubmission
                ? LeaderboardType.IN_SUBMISSION
                : trackType === TrackType.BONUS
                  ? isNamedMap || Random.chance()
                    ? LeaderboardType.RANKED
                    : LeaderboardType.UNRANKED
                  : rankedMainTracks.get(m),
              tags:
                trackType === TrackType.MAIN && !inSubmission
                  ? Random.elements(MapTags.get(m), Random.int(4))
                  : []
            };

            if (trackType === TrackType.MAIN) {
              leaderboard.linear = Zone.isLinearMainTrack(zones);
            }

            if (trackType !== TrackType.STAGE && !inSubmission) {
              leaderboard.tier = Random.int(10, 1);
            }

            return leaderboard;
          })
        )
      );

      // Suggestions are per gamemode + track, not per style, so derive them from
      // a single style's leaderboards to avoid duplicates.
      const uniqueTrackLeaderboards = leaderboards.filter(
        ({ gamemode, style }) => style === [...GamemodeStyles.get(gamemode)][0]
      );

      const submissionSuggestions = () =>
        uniqueTrackLeaderboards
          .filter(({ trackType }) => trackType !== TrackType.STAGE)
          .map(({ gamemode, trackType, trackNum }) => ({
            gamemode,
            trackType,
            trackNum,
            tier: Random.int(10, 1),
            comment: faker.lorem.sentence(),
            type: Random.chance()
              ? LeaderboardType.RANKED
              : LeaderboardType.UNRANKED,
            tags: Random.elements(MapTags.get(gamemode), Random.int(3))
          }));

      const review = async () => ({
        reviewerID: Random.element(userIDs),
        mainText: faker.lorem.paragraphs({ min: 1, max: 3 }),
        imageIDs: Random.chance(0.2)
          ? await Promise.all(
              arrayFrom(randRange(vars.imagesPerReview), async () => {
                const id = `${uuidv4()}.jpeg`;
                await s3.send(
                  new PutObjectCommand({
                    Bucket: s3BucketName,
                    Key: mapReviewAssetPath(id),
                    Body: Random.element(imageBuffers).medium,
                    ContentType: 'image/jpeg'
                  })
                );
                return id;
              })
            )
          : undefined,
        suggestions: uniqueTrackLeaderboards
          .filter(({ trackType }) => trackType !== TrackType.STAGE)
          .filter(() => Random.chance())
          .map(({ gamemode, trackType, trackNum }) => ({
            gamemode,
            trackType,
            trackNum,
            tier: Random.int(10, 1),
            gameplayRating: Random.int(10, 1)
          })),
        editHistory: Random.chance()
          ? arrayFrom(Random.int(5), () => ({
              mainText: faker.lorem.paragraph(),
              date: Random.pastDateInYears()
            }))
          : [],
        ...Random.element([
          { resolved: true, resolverID: Random.element(userIDs) },
          { resolved: false },
          { resolved: null },
          { approves: true }
        ])
      });

      const reviews = await Promise.all(
        arrayFrom(randRange(vars.reviewsPerMap), review)
      );

      //#endregion

      const map = await prisma.mMap.create({
        data: {
          name,
          status,
          submitterID: Random.element(potentialMappers).id,
          ...Random.createdUpdatedDates(),
          info: {
            create: {
              description: faker.lorem.paragraphs().slice(0, 999),
              creationDate: Random.pastDateInYears(),
              youtubeID: Math.random() < 0.01 ? 'kahsl8rggF4' : undefined,
              approvedDate:
                status === MapStatus.APPROVED ? Random.pastDateInYears() : null
            }
          },
          images: await Promise.all(
            arrayFrom(randRange(vars.images), async () => {
              const id = uuidv4();

              const buffer = Random.element(imageBuffers);

              // Could be fancy and bubble up all the promises here to do in parallel
              // but not worth the insane code
              await Promise.all(
                ['small', 'medium', 'large', 'xl'].map((size) =>
                  s3.send(
                    new PutObjectCommand({
                      Bucket: s3BucketName,
                      Key: `img/${id}-${size}.jpg`,
                      Body: buffer[size],
                      ContentType: 'image/jpeg'
                    })
                  )
                )
              );

              return id;
            })
          ),
          stats: {
            create: {
              reviews: Random.int(10000),
              subscriptions: Random.int(10000),
              // plays, completions and timePlayed come from seedPlayStats
              favorites: Random.int(10000)
            }
          },
          reviews: {
            createMany: {
              data: reviews
            }
          },
          reviewStats: {
            create: {
              total: reviews.length,
              approvals: reviews.filter(({ approves }) => approves).length,
              resolved: reviews.filter(({ resolved }) => resolved === true)
                .length,
              unresolved: reviews.filter(({ resolved }) => resolved === false)
                .length
            }
          },
          versions: { createMany: { data: versions } },
          submission: {
            create: {
              type: Random.weighted([
                [MapSubmissionType.ORIGINAL, 1],
                [MapSubmissionType.PORT, 1],
                [MapSubmissionType.SPECIAL, 0.2]
              ]),
              placeholders: arrayFrom(
                randRange(vars.submissionPlaceholders),
                () => ({
                  alias: faker.internet.username(),
                  type: Random.enumValue(MapCreditType),
                  description: faker.lorem.words({ min: 1, max: 4 })
                })
              ),
              dates: { create: submissionsDates() },
              suggestions: submissionSuggestions()
            }
          },
          leaderboards: { createMany: { data: leaderboards } }
        },
        include: {
          versions: { include: { submitter: true } },
          submission: { include: { dates: { include: { user: true } } } },
          reviews: { include: { comments: true } }
        }
      });

      const lastVersion = map.versions.at(-1);
      await prisma.mMap.update({
        where: { id: map.id },
        data: { currentVersion: { connect: { id: lastVersion.id } } }
      });

      await s3.send(
        new PutObjectCommand({
          Bucket: s3BucketName,
          Key: bspPath(lastVersion.bspDownloadId),
          Body: realMap.bsp
        })
      );

      for (const review of map.reviews) {
        await prisma.mapReviewComment.createMany({
          data: arrayFrom(randRange(vars.commentsPerReview), () => ({
            userID: Random.element(users).id,
            text: faker.lorem.sentence(),
            reviewID: review.id
          }))
        });
      }

      const { roles } = await prisma.user.findUnique({
        where: { id: map.submitterID },
        select: { roles: true }
      });

      await prisma.user.update({
        where: { id: map.submitterID },
        data: {
          roles: Bitflags.add(
            roles,
            map.submission.type === MapSubmissionType.PORT
              ? Role.PORTER
              : Role.MAPPER
          )
        }
      });

      await prisma.activity.create({
        data: {
          userID: map.submitterID,
          type: ActivityType.MAP_UPLOADED,
          data: map.id,
          ...Random.createdUpdatedDates()
        }
      });

      if (map.status === MapStatus.APPROVED) {
        await prisma.activity.create({
          data: {
            userID: map.submitterID,
            type: ActivityType.MAP_APPROVED,
            data: map.id,
            ...Random.createdUpdatedDates()
          }
        });
      }

      //#endregion

      //#region Runs

      console.log('Creating runs');
      for (const {
        mapID,
        gamemode,
        trackType,
        trackNum,
        style
      } of await prisma.leaderboard.findMany({
        where: { mapID: map.id }
      })) {
        const numRuns = randRange(vars.runsPerLeaderboard);
        const numPastRuns = Math.max(
          randRange(vars.pastRunsPerLeaderboard),
          numRuns
        );

        const possibleUserIDs = Random.shuffle(userIDs);
        const usedUserIDs = [];

        let time = Random.float(5, 30);
        const runDates = distinctPastDates(numPastRuns);

        await Promise.all(
          arrayFrom(numPastRuns, (i) => {
            time += Random.float(0, 5);
            const createdAt = runDates[i];

            const createLbRun = i < numRuns;
            let userID: number;
            if (createLbRun) {
              userID = possibleUserIDs.pop();
              usedUserIDs.push(userID);
            } else {
              userID = Random.element(usedUserIDs);
            }

            return prisma.pastRun.create({
              data: {
                mmap: { connect: { id: mapID } },
                user: { connect: { id: userID } },
                gamemode,
                trackType,
                trackNum,
                style,
                time,
                createdAt,
                leaderboardRun: createLbRun
                  ? {
                      create: {
                        mmap: { connect: { id: mapID } },
                        user: { connect: { id: userID } },
                        time,
                        createdAt,
                        // Just any SHA1 hash is fine so long as unique, so game
                        // can use for unique compator on these
                        replayHash: createHash('sha1')
                          .update(Math.random().toString())
                          .digest('hex'),
                        splits: {},
                        leaderboard: {
                          connect: {
                            mapID_gamemode_trackType_trackNum_style: {
                              mapID,
                              trackType,
                              trackNum,
                              gamemode,
                              style
                            }
                          }
                        }
                      }
                    }
                  : undefined
              }
            });
          })
        );
      }

      //#endregion

      //#region Credits

      const createCredit = (
        mapID: number,
        userID: number,
        type?: MapCreditType
      ) =>
        prisma.mapCredit
          .create({
            data: {
              type: type ?? Random.enumValue(MapCreditType),
              mapID,
              userID,
              description: faker.lorem.words({ min: 1, max: 4 })
            }
          })
          .catch(); // Ignore any creates that violate uniqueness

      const unusedUserIDs = Random.shuffle(userIDs);
      await parallel(
        // A map should always have at least one author
        () => createCredit(map.id, unusedUserIDs.pop(), MapCreditType.AUTHOR),
        ...arrayFrom(randRange(vars.credits) - 1, () =>
          createCredit(map.id, unusedUserIDs.pop())
        )
      );

      //#endregion
      //#region User Interactions

      for (const userID of userIDs) {
        if (Random.chance(randRange(vars.mapFavoriteChance)))
          await prisma.mapFavorite.create({ data: { userID, mapID: map.id } });

        if (Random.chance(randRange(vars.mapReportChance))) {
          await prisma.report.create({
            data: {
              data: map.id,
              category: Random.enumValue(ReportCategory),
              type: ReportType.MAP_REPORT,
              message: faker.lorem.paragraph(),
              submitterID: userID,
              ...Random.createdUpdatedDates(),
              ...(Random.chance()
                ? {
                    resolved: true,
                    resolverID: Random.element(
                      userIDs.filter((u) => u !== userID)
                    ),
                    resolutionMessage: faker.lorem.paragraph()
                  }
                : { resolved: false })
            }
          });
        }
      }

      console.timeEnd('Added map');
      //#endregion
    }
  } catch (error) {
    console.warn(`Failed creating a map: ${error.message}`);
  }

  //#region Admin Activity

  console.log('Creating admin activity');
  const maps = Random.shuffle(await prisma.mMap.findMany());
  const reports = Random.shuffle(await prisma.report.findMany());
  const adminActivitiesToCreate = users.some(
    ({ roles }) => (roles & Role.ADMIN) !== 0
  )
    ? randRange(vars.adminActivities)
    : 0;
  // Never let admin activities rename, ban, demote or delete dev users.
  const adminTargets = (adminID: number) =>
    users.filter(({ id }) => id !== adminID && !devUserIDs.has(id));
  // Or change the real maps' status; they stay approved.
  const updatableMaps = maps.filter(
    ({ name }) => !realMaps.some((realMap) => realMap.name === name)
  );
  for (let i = 0; i < adminActivitiesToCreate; i++) {
    const adminID = Random.element(userIDs);
    const type = Random.element([
      AdminActivityType.USER_UPDATE,
      AdminActivityType.USER_CREATE_PLACEHOLDER,
      // AdminActivityType.USER_MERGE, // I don't want to simulate the whole merge logic
      AdminActivityType.USER_DELETE,
      ...(updatableMaps.length > 0 ? [AdminActivityType.MAP_UPDATE] : []),
      AdminActivityType.MAP_CONTENT_DELETE,
      AdminActivityType.REPORT_UPDATE,
      AdminActivityType.REPORT_RESOLVE
      // AdminActivityType.REVIEW_DELETED,
      // AdminActivityType.REVIEW_COMMENT_DELETED
    ]);

    let target = 0;
    let oldData: any = {};
    let newData: any = {};
    switch (type) {
      case AdminActivityType.USER_UPDATE:
        switch (Random.int(3)) {
          case 0:
            oldData = Random.element(adminTargets(adminID));
            target = oldData.id;
            newData = await prisma.user.update({
              where: { id: oldData.id },
              data: {
                roles: Bitflags.join(
                  Random.chance(0.1) ? Role.VERIFIED : 0,
                  Random.chance(0.1) ? Role.ADMIN : 0,
                  Random.chance(0.1) ? Role.MODERATOR : 0
                )
              }
            });
            break;
          case 1:
            oldData = Random.element(adminTargets(adminID));
            target = oldData.id;
            newData = await prisma.user.update({
              where: { id: oldData.id },
              data: {
                bans: Bitflags.join(
                  Random.chance(0.1) ? Ban.BIO : 0,
                  Random.chance(0.1) ? Ban.AVATAR : 0,
                  Random.chance(0.1) ? Ban.LEADERBOARDS : 0,
                  Random.chance(0.1) ? Ban.ALIAS : 0
                )
              }
            });
            break;
          case 2:
            oldData = Random.element(adminTargets(adminID));
            target = oldData.id;
            newData = await prisma.user.update({
              where: { id: oldData.id },
              data: {
                alias: faker.internet.username()
              }
            });
            break;
          case 3:
            oldData = Random.element(adminTargets(adminID));
            target = oldData.id;
            newData = await prisma.user.update({
              where: { id: oldData.id },
              data: {
                profile: {
                  update: {
                    bio: faker.lorem
                      .paragraphs({ min: 1, max: 2 })
                      .slice(0, MAX_BIO_LENGTH)
                  }
                }
              },
              include: { profile: true }
            });
            break;
        }
        break;

      case AdminActivityType.USER_CREATE_PLACEHOLDER:
        newData = await prisma.user.create({
          data: {
            alias: faker.internet.username(),
            roles: Role.PLACEHOLDER,
            profile: { create: {} },
            userStats: { create: {} }
          }
        });
        target = newData.id;
        break;
      case AdminActivityType.USER_MERGE: // No
        break;
      case AdminActivityType.USER_DELETE:
        oldData = Random.element(adminTargets(adminID));
        target = oldData.id;
        newData = await prisma.user.update({
          where: { id: oldData.id },
          data: {
            roles: Bitflags.join(oldData.roles, Role.DELETED)
          }
        });
        break;
      case AdminActivityType.MAP_UPDATE:
        oldData = Random.element(updatableMaps);
        target = oldData.id;
        newData = await prisma.mMap.update({
          where: { id: oldData.id },
          data: {
            status: Random.weighted(
              weights.mapStatusWeights.filter(
                (weight) => weight[0] !== oldData.status
              )
            )
          }
        });
        break;
      case AdminActivityType.MAP_CONTENT_DELETE:
        oldData = Random.element(maps);
        target = oldData.id;
        break;
      case AdminActivityType.REPORT_UPDATE:
        oldData = Random.element(reports);
        target = oldData.id;
        newData = await prisma.report.update({
          where: { id: oldData.id },
          data: {
            resolutionMessage: faker.lorem.paragraph()
          }
        });
        break;
      case AdminActivityType.REPORT_RESOLVE:
        oldData = Random.element(reports);
        target = oldData.id;
        newData = await prisma.report.update({
          where: { id: oldData.id },
          data: {
            resolutionMessage: faker.lorem.paragraph(),
            resolved: true
          }
        });
        break;
    }
    await prisma.adminActivity.create({
      data: { type, target, newData, oldData, userID: adminID }
    });
  }

  //#endregion

  // Now that we FINALLY have every map added, generate the static map lists
  // Code here is derived from map-list.service.ts
  for (const type of [FlatMapList.APPROVED, FlatMapList.SUBMISSION]) {
    const maps = await prisma.mMap.findMany({
      where: {
        status:
          type === FlatMapList.APPROVED
            ? MapStatus.APPROVED
            : { in: [MapStatus.PUBLIC_TESTING, MapStatus.FINAL_APPROVAL] }
      },
      select: {
        id: true,
        name: true,
        status: true,
        images: true,
        info: true,
        leaderboards: true,
        credits: {
          select: {
            type: true,
            description: true,
            user: {
              select: { id: true, alias: true, avatar: true, steamID: true }
            }
          }
        },
        createdAt: true,
        currentVersion: { omit: { zones: true, changelog: true, mapID: true } },
        ...(type === FlatMapList.SUBMISSION
          ? {
              submission: true,
              versions: { omit: { zones: true, mapID: true } }
            }
          : {})
      }
    });

    // Unless we illegally cross some module boundaries, we can't use
    // class-transformer @Transform/@Expose/@Excludes here. Trust me, I tried
    // getting CT working, but doesn't even seem possible with esbuild.
    for (const map of maps as any[]) {
      delete map.info.mapID;

      map.currentVersion.downloadURL = `${cdnUrl}/${bspPath(
        map.currentVersion.bspDownloadId
      )}`;

      map.images = map.images.map((image) => ({
        id: image,
        small: s3Url(imgSmallPath(image)),
        medium: s3Url(imgMediumPath(image)),
        large: s3Url(imgLargePath(image)),
        xl: s3Url(imgXlPath(image))
      }));

      map.thumbnail = map.images[0];

      for (const credit of map.credits as any[]) {
        credit.user.steamID = credit.user.steamID?.toString();
        credit.user.avatarURL = steamAvatarUrl(credit.user.avatar);
        delete credit.user.avatar;
        delete credit.mapID;
      }

      for (const leaderboard of map.leaderboards) {
        delete leaderboard.mapID;
      }
    }

    const mapListJson = JSON.stringify(maps);

    if (args.has('--dump-map-list')) {
      writeFileSync(`./map-list-${type}.json`, mapListJson);
    }

    // This is copied directly from map-list-service.ts, see there
    const t1 = Date.now();

    const uncompressed = Buffer.from(mapListJson);
    const header = Buffer.alloc(12);

    header.write('MSML', 0, 'utf8');
    header.writeUInt32LE(uncompressed.length, 4);
    header.writeUInt32LE(maps.length, 8);

    const compressed = await promisify(zlib.deflate)(uncompressed);

    const outBuf = Buffer.concat([header, compressed]);

    console.log(`Generated map list, encoding took ${Date.now() - t1}ms`);

    // Remove map lists from previous seeds, otherwise the backend keeps serving
    // whichever version Valkey (or the highest-numbered file) points to.
    const { Contents: oldMapLists } = await s3.send(
      new ListObjectsV2Command({
        Bucket: s3BucketName,
        Prefix: mapListDir(type)
      })
    );
    if (oldMapLists?.length > 0) {
      await s3.send(
        new DeleteObjectsCommand({
          Bucket: s3BucketName,
          Delete: { Objects: oldMapLists.map(({ Key }) => ({ Key })) }
        })
      );
    }

    await s3.send(
      new PutObjectCommand({
        Bucket: s3BucketName,
        Key: mapListPath(type, 1),
        Body: outBuf
      })
    );
  }

  // Point the backend at the v1 map lists we just generated. Keys copied from
  // map-list.service.ts, if changing there, change here as well.
  await valkey.mset({ 'maplistver:approved': 1, 'maplistver:submission': 1 });

  // Queue every ranked leaderboard for the backend's rank points job. Key and
  // format copied from rank-points.keys.ts, if changing there, change here.
  const rankedLeaderboards = await prisma.leaderboard.findMany({
    where: {
      type: LeaderboardType.RANKED,
      mmap: { status: MapStatus.APPROVED }
    },
    select: {
      mapID: true,
      gamemode: true,
      trackType: true,
      trackNum: true,
      style: true
    }
  });
  if (rankedLeaderboards.length > 0)
    await valkey.sadd(
      'rankpoints:queue',
      ...rankedLeaderboards.map(
        (lb) =>
          `${lb.mapID}:${lb.gamemode}:${lb.trackType}:${lb.trackNum}:${lb.style}`
      )
    );

  //#region Notifications

  console.log('Creating notifications');

  // Wrap in IIFE to allow short-circuiting if test data is missing.
  await (async () => {
    if (devUsers.length === 0) return;

    const notifReview = await prisma.mapReview.findFirst({
      include: { reviewer: true }
    });
    if (notifReview == null) return;

    const [notifComment, notifTestInviteMap] = await Promise.all([
      prisma.mapReviewComment.create({
        data: {
          text: faker.lorem.paragraph(1),
          userID: Random.element(userIDs),
          reviewID: notifReview.id
        },
        include: { user: true }
      }),
      // Somewhat unreliable, but don't want the hassle of even more map creation.
      prisma.mMap.findFirst({
        where: {
          status: MapStatus.PRIVATE_TESTING,
          NOT: { submitterID: { in: devUsers.map((u: User) => u.id) } }
        }
      })
    ]);
    if (notifTestInviteMap == null) {
      console.log(
        'No Private-testing map found, cancelling notification generation'
      );
      return;
    }

    const mapStatuses = Enum.fastValuesNumeric(MapStatus);
    const spamUserID = Random.element(userIDs);

    for (const user of devUsers) {
      // Need this for testing to prevent invalid request to backend on accept/reject.
      await prisma.mapTestInvite.create({
        data: {
          state: MapTestInviteState.UNREAD,
          mapID: notifTestInviteMap.id,
          userID: user.id
        }
      });

      const notifiedUserID = user.id;

      await prisma.notification.createMany({
        data: Array.from({ length: 35 }, (_, i) => ({
          notifiedUserID,
          type: NotificationType.ANNOUNCEMENT,
          json: {
            message: faker.lorem.paragraph()
          },
          userID: spamUserID,
          createdAt: new Date(Date.now() - i) // Stops inconsistent sorting.
        }))
      });

      await prisma.notification.createMany({
        data: Array.from({ length: Enum.length(MapStatus) - 1 }, (_v, i) => ({
          notifiedUserID,
          type: NotificationType.MAP_STATUS_CHANGE,
          json: {
            oldStatus: mapStatuses[i],
            newStatus: mapStatuses[i + 1]
          },
          mapID: Random.element(maps).id,
          userID: Random.element(userIDs)
        }))
      });

      await prisma.notification.createMany({
        data: Random.shuffle([
          // TODO WR achieved
          {
            notifiedUserID,
            type: NotificationType.MAP_TESTING_INVITE,
            mapID: notifTestInviteMap.id,
            userID: Random.element(userIDs)
          },
          {
            notifiedUserID,
            type: NotificationType.MAP_REVIEW_POSTED,
            mapID: notifReview.mapID,
            reviewID: notifReview.id,
            userID: notifReview.reviewer.id
          },
          {
            notifiedUserID,
            type: NotificationType.MAP_REVIEW_COMMENT_POSTED,
            mapID: notifReview.mapID,
            reviewID: notifReview.id,
            reviewCommentID: notifComment.id,
            userID: notifComment.userID // Commenter
          }
        ])
      });
    }
  })();

  //#endregion

  //#endregion

  console.log('Creating play stats');
  await seedPlayStats(prisma);

  await valkey.quit();

  console.log('Done!');
});
