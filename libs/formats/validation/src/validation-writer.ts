import {
  VALIDATION_SECTION_ENTRY_SIZE,
  ValidationHeader,
  ValidationSection
} from './index';

/**
 * Write the header of a validation replay (.mvr). Only used in tests.
 */
export function writeHeader(header: ValidationHeader, buffer: Buffer): void {
  buffer.writeUInt32LE(header.magic, 0);
  buffer.writeUInt16LE(header.formatVersion, 4);
  buffer.writeUInt16LE(header.headerSize, 6);
  buffer.writeBigInt64LE(header.timestamp, 8);
  writeString(buffer, header.mapName, 16, 64);
  writeString(buffer, header.mapHash, 80, 41);
  writeString(buffer, header.zoneHash, 121, 41);
  buffer.writeUInt8(header.gamemode, 162);
  buffer.writeUInt8(header.style, 163);
  buffer.writeUInt8(header.trackType, 164);
  buffer.writeUInt8(header.trackNum, 165);
  buffer.writeFloatLE(header.tickInterval, 166);
  buffer.writeBigUInt64LE(header.playerSteamID, 170);
  buffer.writeDoubleLE(header.runTime, 178);
  writeString(buffer, header.gameVersion, 186, 16);
  writeString(buffer, header.buildID, 202, 41);
  buffer.writeUInt8(header.platform, 243);
  buffer.writeUInt8(header.startKind, 244);
  buffer.writeInt32LE(header.snapshotTick, 245);
  buffer.writeUInt32LE(header.tickCount, 249);
  buffer.writeUInt32LE(header.runStartTick, 253);
  buffer.writeUInt32LE(header.finishTick, 257);
  buffer.writeUInt16LE(header.sectionCount, 261);
}

/**
 * Write the section table that follows the header. Only used in tests.
 */
export function writeSections(
  sections: ValidationSection[],
  buffer: Buffer,
  headerSize: number
): void {
  for (const [i, section] of sections.entries()) {
    const at = headerSize + i * VALIDATION_SECTION_ENTRY_SIZE;
    buffer.write(section.tag, at, 4, 'latin1');
    buffer.writeUInt8(section.compression, at + 4);
    buffer.writeUInt32LE(section.offset, at + 5);
    buffer.writeUInt32LE(section.storedSize, at + 9);
    buffer.writeUInt32LE(section.rawSize, at + 13);
    buffer.writeUInt32LE(section.crc32, at + 17);
  }
}

function writeString(
  buffer: Buffer,
  value: string,
  offset: number,
  size: number
): void {
  buffer.fill(0, offset, offset + size);
  buffer.write(value, offset, size - 1, 'utf8');
}
