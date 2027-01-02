import {
  VALIDATION_HEADER_SIZE,
  VALIDATION_SECTION_ENTRY_SIZE,
  ValidationHeader,
  ValidationSection
} from './index';

/**
 * Parse the header of a validation replay (.mvr).
 * @throws {ValidationReadError}
 */
export function readHeader(buffer: Readonly<Buffer>): ValidationHeader {
  try {
    return {
      magic: buffer.readUInt32LE(0),
      formatVersion: buffer.readUInt16LE(4),
      headerSize: buffer.readUInt16LE(6),
      timestamp: buffer.readBigInt64LE(8),
      mapName: readNullTerminatedString(buffer, 16, 64),
      mapHash: readNullTerminatedString(buffer, 80, 41),
      zoneHash: readNullTerminatedString(buffer, 121, 41),
      gamemode: buffer.readUInt8(162),
      style: buffer.readUInt8(163),
      trackType: buffer.readUInt8(164),
      trackNum: buffer.readUInt8(165),
      tickInterval: buffer.readFloatLE(166),
      playerSteamID: buffer.readBigUInt64LE(170),
      runTime: buffer.readDoubleLE(178),
      gameVersion: readNullTerminatedString(buffer, 186, 16),
      buildID: readNullTerminatedString(buffer, 202, 41),
      platform: buffer.readUInt8(243),
      startKind: buffer.readUInt8(244),
      snapshotTick: buffer.readInt32LE(245),
      tickCount: buffer.readUInt32LE(249),
      runStartTick: buffer.readUInt32LE(253),
      finishTick: buffer.readUInt32LE(257),
      sectionCount: buffer.readUInt16LE(261)
    };
  } catch (error) {
    throw new ValidationReadError(error.code, error.message);
  }
}

/**
 * Parse the section table of a validation replay (.mvr), checking that every
 * section lies inside the buffer.
 * @throws {ValidationReadError}
 */
export function readSections(buffer: Readonly<Buffer>): ValidationSection[] {
  const { headerSize, sectionCount } = readHeader(buffer);
  if (headerSize < VALIDATION_HEADER_SIZE)
    throw new ValidationReadError('ERR_HEADER_SIZE', 'Header is too small');

  const tableEnd = headerSize + sectionCount * VALIDATION_SECTION_ENTRY_SIZE;
  try {
    return Array.from({ length: sectionCount }, (_, i) => {
      const at = headerSize + i * VALIDATION_SECTION_ENTRY_SIZE;
      const section = {
        tag: buffer.toString('latin1', at, at + 4),
        compression: buffer.readUInt8(at + 4),
        offset: buffer.readUInt32LE(at + 5),
        storedSize: buffer.readUInt32LE(at + 9),
        rawSize: buffer.readUInt32LE(at + 13),
        crc32: buffer.readUInt32LE(at + 17)
      };

      if (
        section.offset < tableEnd ||
        section.offset + section.storedSize > buffer.length
      )
        throw new ValidationReadError(
          'ERR_SECTION_BOUNDS',
          `Section ${section.tag} lies outside the file`
        );

      return section;
    });
  } catch (error) {
    if (error instanceof ValidationReadError) throw error;
    throw new ValidationReadError(error.code, error.message);
  }
}

function readNullTerminatedString(
  buffer: Readonly<Buffer>,
  offset: number,
  size: number
): string {
  if (offset + size > buffer.length)
    throw new RangeError('String field lies outside the buffer');

  const field = buffer.subarray(offset, offset + size);
  const end = field.indexOf(0);
  return field.toString('utf8', 0, end === -1 ? size : end);
}

export class ValidationReadError extends Error {
  code: string;

  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}
