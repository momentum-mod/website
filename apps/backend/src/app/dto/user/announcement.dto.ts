import {
  AdminAnnouncement,
  AnnouncementType,
  MAX_ADMIN_ANNOUNCEMENT_LENGTH,
  TemporaryAnnouncement
} from '@momentum/constants';
import { ApiProperty } from '@nestjs/swagger';
import {
  IsBoolean,
  IsOptional,
  IsString,
  MaxLength,
  MinLength
} from 'class-validator';
import { EnumProperty } from '../decorators';

export class AdminAnnouncementDto implements AdminAnnouncement {
  @ApiProperty()
  @IsString()
  @MinLength(1)
  @MaxLength(MAX_ADMIN_ANNOUNCEMENT_LENGTH)
  readonly message: string;

  @ApiProperty({
    required: false,
    description:
      'Send to every connected game client instead of creating a notification for every user'
  })
  @IsBoolean()
  @IsOptional()
  readonly temporary?: boolean;

  @EnumProperty(AnnouncementType, {
    required: false,
    description: 'Only valid for temporary announcements. Defaults to INFO'
  })
  readonly type?: AnnouncementType;
}

export class TemporaryAnnouncementDto implements TemporaryAnnouncement {
  @ApiProperty()
  @IsString()
  readonly message: string;

  @EnumProperty(AnnouncementType)
  readonly type: AnnouncementType;
}
