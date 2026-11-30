import { Transform } from 'class-transformer';
import { IsIn, IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';

const trim = () => Transform(({ value }) => (typeof value === 'string' ? value.trim() : value));

export class CreateOrgUnitDto {
  @trim()
  @IsString()
  @IsNotEmpty({ message: 'Enter a name.' })
  @MaxLength(160, { message: 'The name cannot be longer than 160 characters.' })
  name!: string;
}

export class UpdateOrgUnitDto {
  @trim()
  @IsOptional()
  @IsString()
  @IsNotEmpty({ message: 'The name cannot be empty.' })
  @MaxLength(160, { message: 'The name cannot be longer than 160 characters.' })
  name?: string;

  @IsOptional()
  @IsIn(['ACTIVE', 'INACTIVE'], { message: 'Status must be ACTIVE or INACTIVE.' })
  status?: 'ACTIVE' | 'INACTIVE';
}
