import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { AssistantController, MobileAiController } from './assistant.controller';
import { AssistantService } from './assistant.service';
import { AuthModule } from '../../auth/auth.module';
import { AiInteractionLogModule } from '../ai-interaction-log/ai-interaction-log.module';
import { ClaudeModule } from '../claude/claude.module';
import {
  AiSurfaceConfig,
  AiSurfaceConfigSchema,
} from '../../admin/ai-control/schemas/ai-surface-config.schema';
import { User, UserSchema } from '../../core/users/schemas/user.schema';

/**
 * POST /assistant/chat & POST /ai/chat — App help, navigation, and safety-gated
 * conversational assistant backed by live AiSurfaceConfig + complete app knowledge.
 */
@Module({
  imports: [
    AuthModule,
    AiInteractionLogModule,
    ClaudeModule,
    MongooseModule.forFeature([
      { name: AiSurfaceConfig.name, schema: AiSurfaceConfigSchema },
      { name: User.name, schema: UserSchema },
    ]),
  ],
  controllers: [AssistantController, MobileAiController],
  providers: [AssistantService],
  exports: [AssistantService],
})
export class AssistantModule {}
