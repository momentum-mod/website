import { after, afterEach, before, describe, it } from 'node:test';
import * as assert from 'node:assert/strict';
import { WebsocketTestClient } from '@momentum/test-utils';
import { AnnouncementType, NotificationType, Role } from '@momentum/constants';
import {
  prisma,
  req,
  db,
  wsUrl,
  registerE2ETestFile
} from './support/e2e-environment';

describe('Admin', () => {
  registerE2ETestFile();

  describe('admin/announcement', () => {
    describe('POST', () => {
      let adminToken: string, modToken: string, u1Token: string;
      before(async () => {
        [adminToken, modToken, u1Token] = await Promise.all([
          db.loginNewUser({ data: { roles: Role.ADMIN } }),
          db.loginNewUser({ data: { roles: Role.MODERATOR } }),
          db.loginNewUser()
        ]);
      });

      afterEach(async () => {
        await db.cleanup('notification');
      });
      after(async () => {
        await db.cleanup('user');
      });

      it('should post an announcement to all users', async () => {
        const horseTime = "It's Horse Time!";
        await req.post({
          url: 'admin/announcement',
          status: 201,
          body: { message: horseTime },
          token: adminToken
        });

        const [userCount, notificationsCount] = await Promise.all([
          prisma.user.count(),
          prisma.notification.count({
            where: {
              type: NotificationType.ANNOUNCEMENT,
              json: {
                path: ['message'],
                equals: horseTime
              }
            }
          })
        ]);
        assert.equal(notificationsCount, userCount);
      });

      describe('temporary', () => {
        let openClients: WebsocketTestClient[];

        before(async () => {
          const tokens = await Promise.all([
            db.createAndLoginGameUser().then(([, token]) => token),
            db.createAndLoginGameUser().then(([, token]) => token)
          ]);
          openClients = await Promise.all(
            tokens.map((token) => WebsocketTestClient.connect(wsUrl, token))
          );
        });

        after(async () => {
          await Promise.all(openClients.map((c) => c.close()));
        });

        it('should send the announcement to every connected game client', async () => {
          await req.post({
            url: 'admin/announcement',
            status: 201,
            body: {
              message: 'Servers restarting in 5 minutes',
              temporary: true,
              type: AnnouncementType.WARNING
            },
            token: adminToken
          });

          for (const client of openClients) {
            assert.deepEqual(await client.next(), {
              event: 'announcement',
              data: {
                message: 'Servers restarting in 5 minutes',
                type: AnnouncementType.WARNING
              }
            });
          }
          assert.equal(await prisma.notification.count(), 0);
        });

        it('should default to INFO', async () => {
          await req.post({
            url: 'admin/announcement',
            status: 201,
            body: { message: 'Hello', temporary: true },
            token: adminToken
          });

          for (const client of openClients) {
            assert.deepEqual(await client.next(), {
              event: 'announcement',
              data: { message: 'Hello', type: AnnouncementType.INFO }
            });
          }
        });

        it('should 400 for an invalid type', async () => {
          await req.post({
            url: 'admin/announcement',
            status: 400,
            body: { message: 'Hello', temporary: true, type: 4 },
            token: adminToken
          });
        });
      });

      it('should 400 if type is given for a non-temporary announcement', async () => {
        await req.post({
          url: 'admin/announcement',
          status: 400,
          body: { message: 'Hello', type: AnnouncementType.ERROR },
          token: adminToken
        });
        assert.equal(await prisma.notification.count(), 0);
      });

      it('should 403 for moderators', async () => {
        await req.post({
          url: 'admin/announcement',
          status: 403,
          body: { message: "It's Horse Time!" },
          token: modToken
        });
      });

      it('should 403 for regular users', async () => {
        await req.post({
          url: 'admin/announcement',
          status: 403,
          body: { message: "It's Horse Time!" },
          token: u1Token
        });
      });
    });
  });
});
