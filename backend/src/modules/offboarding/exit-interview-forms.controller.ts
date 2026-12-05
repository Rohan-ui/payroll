import { Body, CanActivate, Controller, ExecutionContext, Get, HttpCode, HttpStatus, Injectable, NotFoundException, Param, ParseUUIDPipe, Post, Put, Req, UseGuards } from '@nestjs/common';
import { Request } from 'express';
import { CurrentTenant } from '@/common/decorators/tenant.decorator';
import { CurrentUser, PublicRoute } from '@/common/decorators/auth.decorators';
import { RequirePermissions } from '@/common/decorators/access.decorators';
import { AuthenticatedTenantUser } from '@/common/interfaces/authenticated-user.interface';
import type { ResponseMeta } from '@/modules/onboarding/offers.service';
import { ExitInterviewFormsService } from './exit-interview-forms.service';
import { SaveExitFormTemplateDto, SendExitFormDto, SubmitExitFormDto } from './dto/exit-interview-forms.dto';

const metaOf = (req: Request): ResponseMeta => ({
  host: req.headers.host,
  ip: req.ip,
  userAgent: typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : undefined,
});

/** Exit interview forms: templates in settings, and the forms sent on an exit. Answers are seen only by those who manage exits. */
@Controller('offboarding')
export class ExitInterviewFormsController {
  constructor(private readonly forms: ExitInterviewFormsService) {}

  @Get('exit-form-templates')
  @RequirePermissions('offboarding.view')
  async templates(@CurrentTenant() tenantId: string) {
    return { success: true, data: await this.forms.listTemplates(tenantId) };
  }

  @Post('exit-form-templates')
  @RequirePermissions('offboarding.manage')
  async createTemplate(@CurrentTenant() tenantId: string, @CurrentUser() actor: AuthenticatedTenantUser, @Body() body: SaveExitFormTemplateDto) {
    return { success: true, data: await this.forms.createTemplate(tenantId, body, actor), message: 'Exit interview form saved' };
  }

  @Put('exit-form-templates/:id')
  @RequirePermissions('offboarding.manage')
  async updateTemplate(@CurrentTenant() tenantId: string, @CurrentUser() actor: AuthenticatedTenantUser, @Param('id') id: string, @Body() body: SaveExitFormTemplateDto) {
    return { success: true, data: await this.forms.updateTemplate(tenantId, id, body, actor), message: 'Exit interview form saved' };
  }

  @Get('separations/:id/exit-forms')
  @RequirePermissions('offboarding.manage')
  async list(@CurrentTenant() tenantId: string, @Param('id', ParseUUIDPipe) id: string) {
    return { success: true, data: await this.forms.listForSeparation(tenantId, id) };
  }

  @Post('separations/:id/exit-forms')
  @RequirePermissions('offboarding.manage')
  async send(@CurrentTenant() tenantId: string, @CurrentUser() actor: AuthenticatedTenantUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: SendExitFormDto) {
    return { success: true, data: await this.forms.send(tenantId, id, body.templateId, actor) };
  }

  @Post('exit-forms/:formId/cancel')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('offboarding.manage')
  async cancel(@CurrentTenant() tenantId: string, @CurrentUser() actor: AuthenticatedTenantUser, @Param('formId', ParseUUIDPipe) formId: string) {
    return { success: true, data: await this.forms.cancel(tenantId, formId, actor), message: 'Form cancelled' };
  }
}

/** Refuses a submission for a link that does not exist before the body is read. */
@Injectable()
class KnownExitFormLinkGuard implements CanActivate {
  constructor(private readonly forms: ExitInterviewFormsService) {}

  async canActivate(context: ExecutionContext) {
    const token = context.switchToHttp().getRequest<Request>().params.token;
    if (typeof token !== 'string' || !(await this.forms.isKnownLink(token))) throw new NotFoundException('This form link is not valid.');
    return true;
  }
}

/** The leaving employee's form link: no sign-in, only the token emailed to them. */
@Controller('public/exit-interview-forms')
export class PublicExitInterviewFormsController {
  constructor(private readonly forms: ExitInterviewFormsService) {}

  @Get(':token')
  @PublicRoute()
  async view(@Param('token') token: string, @Req() req: Request) {
    return { success: true, data: await this.forms.publicView(token, metaOf(req)) };
  }

  @Post(':token')
  @PublicRoute()
  @HttpCode(HttpStatus.OK)
  @UseGuards(KnownExitFormLinkGuard)
  async submit(@Param('token') token: string, @Body() body: SubmitExitFormDto, @Req() req: Request) {
    return { success: true, data: await this.forms.publicSubmit(token, metaOf(req), body.answers), message: 'Form sent in' };
  }
}
