import * as assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  readHeader,
  readSections,
  ValidationReadError
} from './validation-reader';
import { createValidationFile, ValidationHeaderStub } from './validation.stub';
import { VALIDATION_SECTION_ENTRY_SIZE } from './index';

describe('Validation Reader', () => {
  describe('readHeader', () => {
    it('should read back every field of a written header', () => {
      const header = readHeader(createValidationFile());

      assert.deepEqual(header, {
        ...ValidationHeaderStub,
        tickInterval: Math.fround(ValidationHeaderStub.tickInterval)
      });
    });

    it('should throw ValidationReadError on a truncated header', () => {
      assert.throws(() => readHeader(Buffer.alloc(100)), ValidationReadError);
    });
  });

  describe('readSections', () => {
    it('should read the section table', () => {
      const sections = readSections(createValidationFile());

      assert.equal(sections.length, 1);
      assert.equal(sections[0].tag, 'INPT');
      assert.equal(
        sections[0].offset,
        ValidationHeaderStub.headerSize + VALIDATION_SECTION_ENTRY_SIZE
      );
    });

    it('should throw when a section ends after the file', () => {
      const file = createValidationFile();

      assert.throws(
        () => readSections(file.subarray(0, file.length - 1)),
        ValidationReadError
      );
    });

    it('should throw when the section table is cut short', () => {
      const file = createValidationFile();

      assert.throws(
        () => readSections(file.subarray(0, ValidationHeaderStub.headerSize)),
        ValidationReadError
      );
    });
  });
});
