import * as assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { BadRequestException } from '@nestjs/common';
import { splitRunUpload } from './session.controller';

describe('splitRunUpload', () => {
  const body = Buffer.from('replayvalidation');

  it('should take the whole body as the replay without a replay size', () => {
    assert.deepEqual(splitRunUpload(body, undefined), [body, undefined]);
  });

  it('should split the body at the replay size', () => {
    const [replay, validationFile] = splitRunUpload(body, '6');

    assert.equal(replay.toString(), 'replay');
    assert.equal(validationFile.toString(), 'validation');
  });

  it('should give no validation file when the replay is the whole body', () => {
    assert.deepEqual(splitRunUpload(body, String(body.length)), [
      body,
      undefined
    ]);
  });

  for (const size of ['0', '-1', '1.5', '1e1', ' 6', '', '17', ['6', '6']])
    it(`should reject a replay size of ${JSON.stringify(size)}`, () => {
      assert.throws(() => splitRunUpload(body, size), BadRequestException);
    });
});
