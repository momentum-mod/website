import { PrismaClient } from '@momentum/db';
import { prismaWrapper } from './prisma-wrapper.util';
import { seedPlayStats } from './seed-play-stats.util';

// Replaces every player's play stats with made up ones based on the users,
// maps and runs already in the DB. See seedPlayStats for how they're made.
//
// Usage: nx run scripts:seed-play-stats [-- --seed=<-1 to 1>]

prismaWrapper(async (prisma: PrismaClient) => {
  const seedArg = process.argv.find((arg) => arg.startsWith('--seed='));
  const seed = seedArg ? Number(seedArg.split('=')[1]) : undefined;
  if (seed != null && !(seed >= -1 && seed <= 1)) {
    throw new Error('--seed must be a number from -1 to 1');
  }

  await seedPlayStats(prisma, seed);
});
