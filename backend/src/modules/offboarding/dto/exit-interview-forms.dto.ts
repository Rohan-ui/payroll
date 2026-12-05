import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsIn, IsObject, IsOptional, IsString, IsUUID, MaxLength, MinLength, ValidateNested } from 'class-validator';

export const QUESTION_KINDS = ['SHORT_TEXT', 'LONG_TEXT', 'RATING', 'YES_NO', 'CHOICE'] as const;
export type QuestionKind = (typeof QUESTION_KINDS)[number];

export class ExitFormQuestionDto {
  @IsString() @MinLength(3, { message: 'Write each question (at least 3 characters).' }) @MaxLength(300)
  label!: string;

  @IsIn(QUESTION_KINDS)
  kind!: QuestionKind;

  @IsBoolean()
  isRequired!: boolean;

  /** The choices, for a CHOICE question only. */
  @IsOptional() @IsArray() @ArrayMaxSize(10) @IsString({ each: true }) @MaxLength(100, { each: true })
  options?: string[];
}

export class SaveExitFormTemplateDto {
  @IsString() @MinLength(2, { message: 'Name the form.' }) @MaxLength(160)
  name!: string;

  @IsOptional() @IsString() @MaxLength(2000)
  intro?: string;

  @IsArray() @ArrayMinSize(1, { message: 'Add at least one question.' }) @ArrayMaxSize(30, { message: 'A form can have at most 30 questions.' })
  @ValidateNested({ each: true }) @Type(() => ExitFormQuestionDto)
  questions!: ExitFormQuestionDto[];

  @IsOptional() @IsIn(['ACTIVE', 'ARCHIVED'])
  status?: 'ACTIVE' | 'ARCHIVED';
}

export class SendExitFormDto {
  @IsUUID('all', { message: 'Choose a form to send.' })
  templateId!: string;
}

export class SubmitExitFormDto {
  /** Answers by question key; each is checked against its question. */
  @IsObject()
  answers!: Record<string, unknown>;
}
