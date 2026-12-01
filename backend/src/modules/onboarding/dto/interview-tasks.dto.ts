import { Type } from 'class-transformer';
import { IsBoolean, IsIn, IsInt, IsISO8601, IsOptional, IsString, IsUUID, Max, MaxLength, Min, MinLength } from 'class-validator';

/** The most a task can run for: 30 days. */
export const MAX_TASK_HOURS = 720;

export class SaveTaskTemplateDto {
  @IsString() @MinLength(2, { message: 'Give the task a title.' }) @MaxLength(200)
  title!: string;

  @IsString() @MinLength(10, { message: 'Write the instructions the candidate will read (at least 10 characters).' }) @MaxLength(20000)
  instructions!: string;

  @Type(() => Number) @IsInt() @Min(1, { message: 'Give at least 1 hour.' }) @Max(MAX_TASK_HOURS, { message: 'A task can run for at most 720 hours (30 days).' })
  durationHours!: number;

  @IsBoolean() allowsFile!: boolean;
  @IsBoolean() allowsLink!: boolean;
  @IsBoolean() allowsText!: boolean;

  /** Archive to stop offering it; tasks already sent keep their copy. */
  @IsOptional() @IsIn(['ACTIVE', 'ARCHIVED'])
  status?: 'ACTIVE' | 'ARCHIVED';
}

export class SendCandidateTaskDto {
  @IsUUID('all', { message: 'Choose a task template.' })
  templateId!: string;

  /** When the answer is due; the template's duration from now when left out. */
  @IsOptional() @IsISO8601({ strict: true }, { message: 'Choose when the task is due.' })
  dueAt?: string;
}

export class CancelCandidateTaskDto {
  @IsString() @MinLength(3, { message: 'Say why the task is cancelled.' }) @MaxLength(500)
  reason!: string;
}

export class ReviewCandidateTaskDto {
  @Type(() => Number) @IsInt() @Min(1) @Max(5)
  rating!: number;

  @IsOptional() @IsString() @MaxLength(5000)
  notes?: string;
}

/** The candidate's answer; a file, when allowed, comes as multipart alongside. */
export class SubmitCandidateTaskDto {
  @IsOptional() @IsString() @MaxLength(20000)
  text?: string;

  @IsOptional() @IsString() @MaxLength(1000)
  link?: string;
}
