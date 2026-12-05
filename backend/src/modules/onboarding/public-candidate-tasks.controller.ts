import { Body, CanActivate, Controller, ExecutionContext, Get, Header, HttpCode, HttpStatus, Injectable, NotFoundException, Param, Post, Req, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Request } from 'express';
import { PublicRoute } from '@/common/decorators/auth.decorators';
import { InterviewTasksService, UploadedTaskFile } from './interview-tasks.service';
import { MAX_FILE_BYTES } from './candidate-documents';
import { briefResponse } from './file-response';
import { ResponseMeta } from './offers.service';
import { SubmitCandidateTaskDto } from './dto/interview-tasks.dto';

const metaOf = (req: Request): ResponseMeta => ({
  host: req.headers.host,
  ip: req.ip,
  userAgent: typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : undefined,
});

/** Refuses a submission for a link that does not exist before the body is read. */
@Injectable()
class KnownTaskLinkGuard implements CanActivate {
  constructor(private readonly tasks: InterviewTasksService) {}

  async canActivate(context: ExecutionContext) {
    const token = context.switchToHttp().getRequest<Request>().params.token;
    if (typeof token !== 'string' || !(await this.tasks.isKnownLink(token))) throw new NotFoundException('This task link is not valid.');
    return true;
  }
}

/**
 * The candidate's task link: no sign-in, only the token emailed to them. It
 * shows that one task and takes their single answer before the deadline.
 */
@Controller('public/candidate-tasks')
export class PublicCandidateTasksController {
  constructor(private readonly tasks: InterviewTasksService) {}

  @Get(':token')
  @PublicRoute()
  async view(@Param('token') token: string, @Req() req: Request) {
    return { success: true, data: await this.tasks.publicView(token, metaOf(req)) };
  }

  /** The brief HR attached to the task. */
  @Get(':token/brief')
  @PublicRoute()
  @Header('X-Content-Type-Options', 'nosniff')
  @Header('Cache-Control', 'private, no-store')
  async brief(@Param('token') token: string, @Req() req: Request) {
    return briefResponse(await this.tasks.publicBrief(token, metaOf(req)), '1');
  }

  @Post(':token')
  @PublicRoute()
  @HttpCode(HttpStatus.OK)
  @UseGuards(KnownTaskLinkGuard)
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_FILE_BYTES, files: 1 } }))
  async submit(@Param('token') token: string, @Body() body: SubmitCandidateTaskDto, @UploadedFile() file: UploadedTaskFile | undefined, @Req() req: Request) {
    return { success: true, data: await this.tasks.publicSubmit(token, metaOf(req), body, file), message: 'Task submitted' };
  }
}
