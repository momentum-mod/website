import { after, before, describe, it } from 'node:test';
import * as assert from 'node:assert/strict';
import { FlatMapList, MapStatus, Role } from '@momentum/constants';
import {
  req,
  db,
  fileStore,
  registerE2ETestFile
} from './support/e2e-environment';

describe('Admin', () => {
  registerE2ETestFile();

  describe('admin/regenerate-map-list', () => {
    describe('POST', () => {
      let adminToken: string, modToken: string, u1Token: string;
      let approvedMap, submissionMap;

      before(async () => {
        [adminToken, modToken, u1Token, approvedMap, submissionMap] =
          await Promise.all([
            db.loginNewUser({ data: { roles: Role.ADMIN } }),
            db.loginNewUser({ data: { roles: Role.MODERATOR } }),
            db.loginNewUser(),
            db.createMap({ status: MapStatus.APPROVED }),
            db.createMap({ status: MapStatus.PUBLIC_TESTING })
          ]);
      });

      after(() => db.cleanup('user', 'mMap'));

      async function getVersions() {
        const { body } = await req.get({
          url: 'maps/maplistversion',
          status: 200,
          token: adminToken
        });
        return body;
      }

      async function getListedMapIDs(type: FlatMapList, version: number) {
        const { data } = await fileStore.getMapListVersion(type, version);
        return data.map(({ id }) => id);
      }

      for (const role of ['admin', 'moderator']) {
        it(`should immediately regenerate both map lists for ${role}s`, async () => {
          const old = await getVersions();

          await req.post({
            url: 'admin/regenerate-map-list',
            status: 204,
            token: role === 'admin' ? adminToken : modToken
          });

          const { approved, submissions } = await getVersions();
          assert.equal(approved, old.approved + 1);
          assert.equal(submissions, old.submissions + 1);

          assert.deepEqual(
            await getListedMapIDs(FlatMapList.APPROVED, approved),
            [approvedMap.id]
          );
          assert.deepEqual(
            await getListedMapIDs(FlatMapList.SUBMISSION, submissions),
            [submissionMap.id]
          );
        });
      }

      it('should 403 for regular users', async () => {
        await req.post({
          url: 'admin/regenerate-map-list',
          status: 403,
          token: u1Token
        });
      });

      it('should 401 when no access token is provided', async () => {
        await req.unauthorizedTest('admin/regenerate-map-list', 'post');
      });
    });
  });
});
