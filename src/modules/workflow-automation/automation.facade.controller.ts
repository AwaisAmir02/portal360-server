import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { UserRole, WorkflowAutomationStatus } from '@prisma/client';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import { CreateWorkflowDto } from './dto/create-workflow.dto';
import { GenerateWorkflowFromPromptDto } from './dto/generate-workflow-from-prompt.dto';
import { RunWorkflowPromptDto } from './dto/run-workflow-prompt.dto';
import { RunWorkflowDto } from './dto/run-workflow.dto';
import { UpdateWorkflowDto } from './dto/update-workflow.dto';
import { WorkflowAutomationService } from './workflow-automation.service';

/**
 * Public-compatible REST alias for integrations / tools (`/api/automation`).
 * Mirrors {@link WorkflowAutomationController} handlers.
 */
@ApiTags('Automation')
@ApiBearerAuth('access-token')
@Controller('automation')
export class AutomationFacadeController {
  constructor(private readonly automation: WorkflowAutomationService) {}

  @Roles(UserRole.USER, UserRole.CLIENT)
  @Get('stats')
  @ApiOperation({ summary: 'Get automation statistics for this workspace' })
  stats(@CurrentUser() actor: AuthenticatedUser) {
    return this.automation.getStats(actor);
  }

  /** Spec-friendly alias for prompt → structured draft (same payload as `/workflow-automation/draft-from-prompt`). */
  @Roles(UserRole.USER, UserRole.CLIENT)
  @Post('parse-prompt')
  @ApiOperation({ summary: 'Turn a plain-language brief into an automation preview' })
  parsePrompt(
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: GenerateWorkflowFromPromptDto,
  ) {
    return this.automation.generateDraftFromPrompt(actor, dto);
  }

  /** One-off intelligent run — same semantics as `/workflow-automation/prompt-run`. */
  @Roles(UserRole.USER, UserRole.CLIENT)
  @Post('manual-run')
  @ApiOperation({
    summary: 'Run automation once without saving (guided “try it” path)',
  })
  manualRun(
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: RunWorkflowPromptDto,
  ) {
    return this.automation.runPrompt(actor, dto);
  }

  @Roles(UserRole.USER, UserRole.CLIENT)
  @Post('prompt-run')
  @ApiOperation({ summary: 'Run a one-off AI prompt automation' })
  runPrompt(
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: RunWorkflowPromptDto,
  ) {
    return this.automation.runPrompt(actor, dto);
  }

  @Roles(UserRole.USER, UserRole.CLIENT)
  @Post('draft-from-prompt')
  @ApiOperation({
    summary: 'Generate an automation workflow draft from a prompt',
  })
  generateDraft(
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: GenerateWorkflowFromPromptDto,
  ) {
    return this.automation.generateDraftFromPrompt(actor, dto);
  }

  @Roles(UserRole.USER, UserRole.CLIENT)
  @Get()
  @ApiOperation({
    summary: 'List saved automation workflows for this workspace',
  })
  list(@CurrentUser() actor: AuthenticatedUser) {
    return this.automation.list(actor);
  }

  @Roles(UserRole.USER, UserRole.CLIENT)
  @Post()
  @ApiOperation({ summary: 'Create a saved automation workflow' })
  create(
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: CreateWorkflowDto,
  ) {
    return this.automation.create(actor, dto);
  }

  @Roles(UserRole.USER, UserRole.CLIENT)
  @Get(':workflowId/runs')
  @ApiOperation({ summary: 'Get execution run history for a workflow' })
  @ApiQuery({ name: 'limit', required: false, type: Number })
  getRuns(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('workflowId') workflowId: string,
    @Query('limit') limit?: string,
  ) {
    return this.automation.getRuns(actor, workflowId, limit ? Number(limit) : 50);
  }

  @Roles(UserRole.USER, UserRole.CLIENT)
  @Post(':workflowId/test')
  @ApiOperation({
    summary: 'Run a workflow in sandbox mode (manual trigger context)',
  })
  runTest(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('workflowId') workflowId: string,
    @Body() dto: RunWorkflowDto,
  ) {
    return this.automation.runSavedWorkflow(actor, workflowId, dto);
  }

  @Roles(UserRole.USER, UserRole.CLIENT)
  @Post(':workflowId/activate')
  @ApiOperation({ summary: 'Set workflow to ACTIVE' })
  activate(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('workflowId') workflowId: string,
  ) {
    return this.automation.update(actor, workflowId, {
      status: WorkflowAutomationStatus.ACTIVE,
    });
  }

  @Roles(UserRole.USER, UserRole.CLIENT)
  @Post(':workflowId/deactivate')
  @ApiOperation({ summary: 'Set workflow to PAUSED' })
  deactivate(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('workflowId') workflowId: string,
  ) {
    return this.automation.update(actor, workflowId, {
      status: WorkflowAutomationStatus.PAUSED,
    });
  }

  @Roles(UserRole.USER, UserRole.CLIENT)
  @Patch(':workflowId/toggle')
  toggle(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('workflowId') workflowId: string,
  ) {
    return this.automation.toggleStatus(actor, workflowId);
  }

  @Roles(UserRole.USER, UserRole.CLIENT)
  @Get(':workflowId/logs')
  @ApiOperation({
    summary: 'Execution history (same data as workspace run log)',
  })
  runLogs(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('workflowId') workflowId: string,
    @Query('limit') limit?: string,
  ) {
    return this.automation.getRuns(actor, workflowId, limit ? Number(limit) : 50);
  }

  @Roles(UserRole.USER, UserRole.CLIENT)
  @Get(':workflowId')
  findOne(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('workflowId') workflowId: string,
  ) {
    return this.automation.findOne(actor, workflowId);
  }

  @Roles(UserRole.USER, UserRole.CLIENT)
  @Patch(':workflowId')
  update(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('workflowId') workflowId: string,
    @Body() dto: UpdateWorkflowDto,
  ) {
    return this.automation.update(actor, workflowId, dto);
  }

  @Roles(UserRole.USER, UserRole.CLIENT)
  @Delete(':workflowId')
  archive(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('workflowId') workflowId: string,
  ) {
    return this.automation.archive(actor, workflowId);
  }

  @Roles(UserRole.USER, UserRole.CLIENT)
  @Post(':workflowId/run')
  runSavedWorkflow(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('workflowId') workflowId: string,
    @Body() dto: RunWorkflowDto,
  ) {
    return this.automation.runSavedWorkflow(actor, workflowId, dto);
  }
}
