import { Body, Controller, Param, Post } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Public } from '../../common/decorators/public.decorator';
import { ResolveShareDto } from './dto/resolve-share.dto';
import { UserPersonalFilesService } from './user-personal-files.service';

@ApiTags('Public')
@Controller('public')
export class PublicFileShareController {
  constructor(private readonly files: UserPersonalFilesService) {}

  @Public()
  @Post('file-share/:token')
  @ApiOperation({
    summary: 'Unlock a password-protected file share (no auth)',
  })
  resolve(
    @Param('token') token: string,
    @Body() body: ResolveShareDto,
  ) {
    return this.files.resolveShare(token, body.password);
  }
}
