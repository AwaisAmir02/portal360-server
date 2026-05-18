import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { UserRole } from '@prisma/client';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import { AddAttachmentDto } from './dto/add-attachment.dto';
import { AddChecklistItemDto } from './dto/add-checklist-item.dto';
import { AddCommentDto } from './dto/add-comment.dto';
import { ListTasksQueryDto } from './dto/list-tasks-query.dto';
import { CreateTaskDto } from './dto/create-task.dto';
import { UpdateChecklistItemDto } from './dto/update-checklist-item.dto';
import { UpdateTaskDto } from './dto/update-task.dto';
import { CreateSubtaskDto } from './dto/create-subtask.dto';
import { UpdateSubtaskDto } from './dto/update-subtask.dto';
import { ChangeBillingModeDto } from './dto/change-billing-mode.dto';
import { AddTaskBillingItemDto } from './dto/add-task-billing-item.dto';
import { CreateBillingItemDto } from './dto/create-billing-item.dto';
import { TasksService } from './tasks.service';

@ApiTags('Tasks')
@ApiBearerAuth('access-token')
@Controller('tasks')
export class TasksController {
  constructor(private readonly tasksService: TasksService) {}

  @Roles(UserRole.USER)
  @Post()
  @ApiOperation({ summary: 'Create task' })
  create(@CurrentUser() actor: AuthenticatedUser, @Body() dto: CreateTaskDto) {
    return this.tasksService.create(actor, dto);
  }

  @Roles(UserRole.USER)
  @Get('billing-items')
  @ApiOperation({ summary: 'List billing items for the tenant' })
  listBillingItems(@CurrentUser() actor: AuthenticatedUser) {
    return this.tasksService.listBillingItems(actor);
  }

  @Roles(UserRole.USER)
  @Post('billing-items')
  @ApiOperation({ summary: 'Create a new billing item' })
  createBillingItem(
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: CreateBillingItemDto,
  ) {
    return this.tasksService.createBillingItem(actor, dto);
  }

  @Roles(UserRole.USER, UserRole.CLIENT)
  @Get('summary')
  @ApiOperation({
    summary: 'Task counts by status/priority and open tasks per worksheet (fast)',
  })
  summary(@CurrentUser() actor: AuthenticatedUser) {
    return this.tasksService.getSummary(actor);
  }

  @Roles(UserRole.USER, UserRole.CLIENT)
  @Get()
  @ApiOperation({
    summary:
      'List tasks (paginated; filters: status, worksheetId, assignedToUserId, q)',
  })
  list(
    @CurrentUser() actor: AuthenticatedUser,
    @Query() query: ListTasksQueryDto,
  ) {
    return this.tasksService.list(actor, query);
  }

  @Roles(UserRole.USER)
  @Post(':id/duplicate')
  @ApiOperation({
    summary:
      'Duplicate task (same worksheet; copies title with “ (copy)”, description, checklist lines)',
  })
  duplicate(@CurrentUser() actor: AuthenticatedUser, @Param('id') id: string) {
    return this.tasksService.duplicate(actor, id);
  }

  @Roles(UserRole.USER, UserRole.CLIENT)
  @Get(':id')
  @ApiOperation({
    summary:
      'Get task by id with worksheet, assignees, comments (with authors), attachments, checklist, time entries',
  })
  getOne(@CurrentUser() actor: AuthenticatedUser, @Param('id') id: string) {
    return this.tasksService.findOne(actor, id);
  }

  @Roles(UserRole.USER, UserRole.CLIENT)
  @Get(':id/logs')
  @ApiOperation({ summary: 'Get task activity logs' })
  logs(@CurrentUser() actor: AuthenticatedUser, @Param('id') id: string) {
    return this.tasksService.logs(actor, id);
  }

  @Roles(UserRole.USER, UserRole.CLIENT)
  @Patch(':id/billing-mode')
  @ApiOperation({ summary: 'Change task billing mode' })
  changeBillingMode(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: ChangeBillingModeDto,
  ) {
    return this.tasksService.changeBillingMode(actor, id, dto);
  }

  @Roles(UserRole.USER, UserRole.CLIENT)
  @Patch(':id')
  @ApiOperation({ summary: 'Update task' })
  update(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: UpdateTaskDto,
  ) {
    return this.tasksService.update(actor, id, dto);
  }

  @Roles(UserRole.USER)
  @Delete(':id')
  @ApiOperation({ summary: 'Delete task' })
  remove(@CurrentUser() actor: AuthenticatedUser, @Param('id') id: string) {
    return this.tasksService.remove(actor, id);
  }

  @Roles(UserRole.USER, UserRole.CLIENT)
  @Post(':id/comments')
  @ApiOperation({ summary: 'Add task comment' })
  addComment(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: AddCommentDto,
  ) {
    return this.tasksService.addComment(actor, id, dto);
  }

  @Roles(UserRole.USER, UserRole.CLIENT)
  @Patch(':taskId/comments/:commentId')
  @ApiOperation({ summary: 'Update task comment' })
  updateComment(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('taskId') taskId: string,
    @Param('commentId') commentId: string,
    @Body() dto: AddCommentDto,
  ) {
    return this.tasksService.updateComment(actor, taskId, commentId, dto);
  }

  @Roles(UserRole.USER, UserRole.CLIENT)
  @Delete(':taskId/comments/:commentId')
  @ApiOperation({ summary: 'Delete task comment' })
  deleteComment(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('taskId') taskId: string,
    @Param('commentId') commentId: string,
  ) {
    return this.tasksService.deleteComment(actor, taskId, commentId);
  }

  @Roles(UserRole.USER, UserRole.CLIENT)
  @Post(':id/start-timer')
  @ApiOperation({ summary: 'Start task timer' })
  startTimer(@CurrentUser() actor: AuthenticatedUser, @Param('id') id: string) {
    return this.tasksService.startTimer(actor, id);
  }

  @Roles(UserRole.USER, UserRole.CLIENT)
  @Post(':id/stop-timer')
  @ApiOperation({ summary: 'Stop task timer' })
  stopTimer(@CurrentUser() actor: AuthenticatedUser, @Param('id') id: string) {
    return this.tasksService.stopTimer(actor, id);
  }

  @Roles(UserRole.USER, UserRole.CLIENT)
  @Post(':id/attachments')
  @ApiOperation({ summary: 'Add task attachment' })
  addAttachment(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: AddAttachmentDto,
  ) {
    return this.tasksService.addAttachment(actor, id, dto);
  }

  @Roles(UserRole.USER, UserRole.CLIENT)
  @Post(':id/attachments/upload')
  @UseInterceptors(
    FileInterceptor('file', { limits: { fileSize: 50_000_000 } }),
  )
  @ApiOperation({
    summary: 'Upload task attachment directly to secure storage',
  })
  uploadAttachment(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
    @UploadedFile() file: Express.Multer.File,
  ) {
    return this.tasksService.uploadAttachment(actor, id, file);
  }

  @Roles(UserRole.USER, UserRole.CLIENT)
  @Post(':id/checklist')
  @ApiOperation({ summary: 'Add checklist item' })
  addChecklist(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: AddChecklistItemDto,
  ) {
    return this.tasksService.addChecklistItem(actor, id, dto);
  }

  @Roles(UserRole.USER, UserRole.CLIENT)
  @Patch(':taskId/checklist/:itemId')
  @ApiOperation({ summary: 'Update checklist item' })
  updateChecklist(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('taskId') taskId: string,
    @Param('itemId') itemId: string,
    @Body() dto: UpdateChecklistItemDto,
  ) {
    return this.tasksService.updateChecklistItem(actor, taskId, itemId, dto);
  }

  @Roles(UserRole.USER, UserRole.CLIENT)
  @Delete(':taskId/checklist/:itemId')
  @ApiOperation({ summary: 'Delete checklist item' })
  deleteChecklist(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('taskId') taskId: string,
    @Param('itemId') itemId: string,
  ) {
    return this.tasksService.deleteChecklistItem(actor, taskId, itemId);
  }

  @Roles(UserRole.USER)
  @Post(':taskId/subtasks')
  @ApiOperation({
    summary: 'Add subtask (title, optional assignees, due date, priority)',
  })
  createSubtask(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('taskId') taskId: string,
    @Body() dto: CreateSubtaskDto,
  ) {
    return this.tasksService.createSubtask(actor, taskId, dto);
  }

  @Roles(UserRole.USER)
  @Patch(':taskId/subtasks/:subtaskId')
  @ApiOperation({
    summary: 'Update subtask (use assignedToIds to replace assignees)',
  })
  updateSubtask(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('taskId') taskId: string,
    @Param('subtaskId') subtaskId: string,
    @Body() dto: UpdateSubtaskDto,
  ) {
    return this.tasksService.updateSubtask(actor, taskId, subtaskId, dto);
  }

  @Roles(UserRole.USER)
  @Delete(':taskId/subtasks/:subtaskId')
  @ApiOperation({ summary: 'Soft-delete subtask' })
  removeSubtask(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('taskId') taskId: string,
    @Param('subtaskId') subtaskId: string,
  ) {
    return this.tasksService.removeSubtask(actor, taskId, subtaskId);
  }

  @Roles(UserRole.USER, UserRole.CLIENT)
  @Get(':id/billing-items')
  @ApiOperation({ summary: 'Get billing items for a task' })
  getTaskBillingItems(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
  ) {
    return this.tasksService.getTaskBillingItems(actor, id);
  }

  @Roles(UserRole.USER, UserRole.CLIENT)
  @Post(':id/billing-items')
  @ApiOperation({ summary: 'Add billing item to task' })
  addTaskBillingItem(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: AddTaskBillingItemDto,
  ) {
    return this.tasksService.addTaskBillingItem(actor, id, dto);
  }
}
