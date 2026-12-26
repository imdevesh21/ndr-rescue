import 'reflect-metadata';
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { GeminiService } from './agent/gemini.service';
import { config } from './config';
import { ConversationService } from './conversation.service';
import { DbService } from './db.service';
import { ChatController, CronController, EvalController, HealthController, OpsController, WebhookController } from './http/controllers';
import { MetricsService } from './http/metrics.service';
import { TimelineService } from './timeline.service';
import { TmsClient } from './tms/tms.client';
import { WritebackService } from './tms/writeback.service';
import { WorkerService } from './worker.service';

@Module({
  controllers: [HealthController, CronController, EvalController, ChatController, WebhookController, OpsController],
  providers: [DbService, TimelineService, TmsClient, WritebackService, GeminiService, ConversationService, WorkerService, MetricsService],
})
export class AppModule {}

export async function createApp(): Promise<NestExpressApplication> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { logger: ['error', 'warn', 'log'] });
  app.useBodyParser('json', { limit: '20kb' });
  app.enableShutdownHooks();
  const web = join(__dirname, '../../web/dist');
  if (existsSync(web)) {
    app.useStaticAssets(web);
    app.use((req: any, res: any, next: () => void) =>
      req.method === 'GET' && !req.path.startsWith('/api/') ? res.sendFile(join(web, 'index.html')) : next(),
    );
  }
  return app;
}

if (require.main === module) {
  if (process.env.NODE_ENV === 'production' && !config.appSecret) throw new Error('Set APP_SECRET before starting in production');
  createApp().then((app) => app.listen(config.port, '0.0.0.0'));
}
