import * as assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { RunValidationStatus } from '@momentum/constants';
import * as ReplayFile from '@momentum/formats/replay';
import * as ValidationFile from '@momentum/formats/validation';
import { checkValidationFile } from './run-validation-file';

describe('checkValidationFile', () => {
  const { ValidationHeaderStub: stub, createValidationFile } =
    ValidationFile.Stubs;
  // What reading a written replay header gives
  const replay: ReplayFile.ReplayHeader = {
    ...ReplayFile.Stubs.ReplayHeaderStub,
    tickInterval: Math.fround(ReplayFile.Stubs.ReplayHeaderStub.tickInterval)
  };
  const check = (
    header: Partial<ValidationFile.ValidationHeader> = {},
    zoneHash: string | null = stub.zoneHash
  ) => checkValidationFile(createValidationFile(header), replay, zoneHash);

  it('should leave the file of the same run pending', () => {
    const result = check();

    assert.equal(result.status, RunValidationStatus.PENDING);
    assert.equal(result.code, undefined);
    assert.equal(result.header.tickCount, stub.tickCount);
  });

  it('should compare hashes without regard to case', () => {
    const result = check(
      { mapHash: 'a'.repeat(40) },
      stub.zoneHash.toLowerCase()
    );

    assert.equal(result.status, RunValidationStatus.PENDING);
  });

  for (const [field, value] of [
    ['mapName', 'bhop_other'],
    ['mapHash', 'D'.repeat(40)],
    ['gamemode', stub.gamemode + 1],
    ['style', stub.style + 1],
    ['trackType', stub.trackType + 1],
    ['trackNum', stub.trackNum + 1],
    ['playerSteamID', 2n],
    ['tickInterval', 0.015],
    ['runTime', stub.runTime - 0.01],
    ['finishTick', ValidationFile.VALIDATION_NO_FINISH_TICK]
  ] as const)
    it(`should refuse a file with another ${field} than the replay`, () => {
      const result = check({ [field]: value });

      assert.equal(result.status, RunValidationStatus.REFUSED);
      assert.equal(result.code, 'run_mismatch');
      assert.ok(result.header);
    });

  it('should refuse a file with a bad magic', () => {
    const result = check({ magic: 1 });

    assert.equal(result.status, RunValidationStatus.REFUSED);
    assert.equal(result.code, 'file_malformed');
  });

  it('should refuse a truncated file', () => {
    const file = createValidationFile();
    for (const length of [0, 100, stub.headerSize, file.length - 1]) {
      const result = checkValidationFile(
        file.subarray(0, length),
        replay,
        stub.zoneHash
      );

      assert.equal(result.status, RunValidationStatus.REFUSED);
      assert.equal(result.code, 'file_malformed');
    }
  });

  it('should not support another format version', () => {
    const result = check({ formatVersion: stub.formatVersion + 1 });

    assert.equal(result.status, RunValidationStatus.UNSUPPORTED);
    assert.equal(result.code, 'format_version');
  });

  it('should not support a file made on other zones', () => {
    for (const zoneHash of ['E'.repeat(40), null]) {
      const result = check({}, zoneHash);

      assert.equal(result.status, RunValidationStatus.UNSUPPORTED);
      assert.equal(result.code, 'zone_version');
    }
  });
});
