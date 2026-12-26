import { waitUntil } from '@vercel/functions';
import {
  BadRequestException, Body, CanActivate, Controller, ExecutionContext, ForbiddenException, Get, Headers, HttpCode, Injectable,
  NotFoundException, Param, Post, Query, UnauthorizedException, UseGuards,
} from '@nestjs/common';
import { config } from '../config';
import { ConversationService } from '../conversation.service';
import { DbService } from '../db.service';
import { sameSecret } from '../secrets';
import { TimelineService } from '../timeline.service';
import { TmsClient } from '../tms/tms.client';
import { WorkerService } from '../worker.service';
import { MetricsService } from './metrics.service';

const text = (v: unknown, name: string, max = 1000): string => {
  if (typeof v !== 'string' || !v.trim()) throw new BadRequestException(`"${name}" is required`);
  return v.trim().slice(0, max);
};
const asMessages = (list: string[]) => list.map((t) => ({ text: t }));

/** Uses normal traffic to keep background jobs moving on Vercel. The job lock makes extra calls harmless. */
const nudge = (worker: WorkerService) => {
  if (config.serverless) waitUntil(worker.tick(50_000).catch(() => undefined));
};

/** Called every few minutes by the GitHub Actions schedule in .github/workflows/tick.yml. */
@Controller('api/cron/tick')
export class CronController {
  constructor(private readonly worker: WorkerService) {}
  @Get() async run(@Headers('authorization') auth = '') {
    if (!sameSecret(auth.replace(/^Bearer /, ''), config.cronSecret)) throw new NotFoundException();
    return { ran: await this.worker.tick(200_000) };
  }
}

@Controller('api/health')
export class HealthController {
  constructor(private readonly db: DbService) {}
  @Get() async get() {
    await this.db.one('select 1');
    return { ok: true };
  }
}

/** The contest's test hooks. Off unless EVAL_HOOKS=true. */
@Injectable()
export class EvalGuard implements CanActivate {
  canActivate() {
    if (!config.evalHooks) throw new NotFoundException();
    return true;
  }
}

@Controller('api/eval/conversations')
@UseGuards(EvalGuard)
export class EvalController {
  constructor(private readonly chats: ConversationService) {}

  @Post() @HttpCode(200)
  async start(@Body() b: any) {
    const c = await this.chats.startByAwb(text(b?.awb, 'awb', 100), text(b?.tms_api_key, 'tms_api_key', 500), 'eval');
    return { conversation_id: c!.id, messages: asMessages(c!.messages) };
  }

  @Post(':id/messages') @HttpCode(200)
  async message(@Param('id') id: string, @Body() b: any) {
    return { messages: asMessages(await this.chats.inbound(id, text(b?.text, 'text'))) };
  }
}

/** The customer's WhatsApp-style chat. The long random token in the link is the only way in. */
@Controller('api/chat/:token')
export class ChatController {
  constructor(private readonly chats: ConversationService) {}

  @Get() async get(@Param('token') token: string) {
    const c = await this.chats.byToken(token);
    const messages = await this.chats.messages(c.id);
    return { brand: c.brand, optedOut: c.state.phase === 'opted_out', messages };
  }

  @Post() @HttpCode(200)
  async send(@Param('token') token: string, @Body() b: any) {
    const c = await this.chats.byToken(token);
    await this.chats.inbound(c.id, text(b?.text, 'text'));
    return { ok: true };
  }
}

/** We trust only the AWB in a webhook, and read the event itself from the TMS. */
@Controller('api/webhooks/tms/:secret')
export class WebhookController {
  constructor(private readonly tms: TmsClient, private readonly worker: WorkerService) {}

  @Post() @HttpCode(202)
  async receive(@Param('secret') secret: string, @Body() b: any) {
    if (!sameSecret(secret, config.webhookSecret)) throw new NotFoundException();
    const awb = b?.awb ?? b?.data?.awb ?? b?.ndr?.awb ?? b?.event?.awb;
    if (typeof awb === 'string') {
      // The short wait lets a test delivery made in the console start its own chat first.
      // If anything fails here, the next poll picks the event up.
      const work = new Promise((r) => setTimeout(r, 5000))
        .then(() => this.tms.ndrByAwb(config.tmsKey, awb)).then((n) => n && this.worker.startLive(n)).catch(() => undefined);
      if (config.serverless) waitUntil(work);
    }
    return { ok: true };
  }
}

@Injectable()
export class OpsGuard implements CanActivate {
  canActivate(ctx: ExecutionContext) {
    if (!config.opsPassword) throw new ForbiddenException('Set OPS_PASSWORD to use the console');
    const h = String(ctx.switchToHttp().getRequest().headers.authorization || '');
    if (!sameSecret(h.replace(/^Bearer /, ''), config.opsPassword)) throw new UnauthorizedException('Wrong password');
    return true;
  }
}

const maskPhone = (p?: string) => (p ? `******${p.slice(-4)}` : null);

@Controller('api/ops')
@UseGuards(OpsGuard)
export class OpsController {
  constructor(
    private readonly db: DbService,
    private readonly chats: ConversationService,
    private readonly timeline: TimelineService,
    private readonly metricsService: MetricsService,
    private readonly tms: TmsClient,
    private readonly worker: WorkerService,
  ) {}

  @Get('metrics') metrics(@Query('source') source?: string) {
    return this.metricsService.get(source);
  }

  @Get('sync') async sync() {
    nudge(this.worker);
    return { connected: !!config.tmsKey, last: await this.worker.lastSync() };
  }

  @Get('conversations')
  async list(@Query() q: Record<string, string>) {
    const where: string[] = [];
    const params: unknown[] = [];
    const eq = (col: string, v?: string) => v && (params.push(v), where.push(`c.${col} = $${params.length}`));
    eq('status', q.status);
    eq('reason_code', q.reason);
    eq('language', q.language);
    eq('brand', q.brand);
    eq('source', q.source);
    if (q.search) (params.push(`%${q.search.replace(/[%_\\]/g, '')}%`), where.push(`(c.awb ilike $${params.length} or n.data->'customer'->>'name' ilike $${params.length})`));
    const filter = where.length ? 'where ' + where.join(' and ') : '';
    const from = `from conversations c join ndrs n on n.tenant=c.tenant and n.awb=c.awb ${filter}`;
    const total = await this.db.one(`select count(*)::int as n ${from}`, ...params);
    const page = Math.max(1, Number(q.page) || 1);
    const rows = await this.db.all(
      `select c.id, c.awb, c.brand, c.reason_code, c.language, c.status, c.outcome, c.attention, c.human, c.source, c.started_at,
              coalesce(greatest(c.last_in_at, c.last_out_at), c.started_at) as last_at, n.data->'customer'->>'name' as customer,
              (select text from messages m where m.conversation_id=c.id order by m.id desc limit 1) as last_message
       ${from}
       order by (c.status='needs_human') desc, last_at desc limit 50 offset ${(page - 1) * 50}`,
      ...params,
    );
    return { total: total!.n, page, rows };
  }

  @Get('conversations/:id')
  async one(@Param('id') id: string) {
    const c = await this.chats.get(id);
    const ndr = await this.chats.ndr(c);
    const { key_enc: _hidden, tenant: _t, state, ...rest } = c;
    return {
      ...rest,
      written: state.written,
      ndr: { ...ndr, customer: { ...ndr.customer, phone: maskPhone(ndr.customer.phone) } },
      messages: await this.chats.messages(id),
      timeline: await this.timeline.forShipment(c.tenant, c.awb),
    };
  }

  @Post('conversations/:id/takeover') @HttpCode(200)
  async takeover(@Param('id') id: string, @Body() b: any) {
    await this.chats.takeover(id, b?.on === true);
    return { ok: true };
  }

  @Post('conversations/:id/messages') @HttpCode(200)
  async message(@Param('id') id: string, @Body() b: any) {
    await this.chats.opsMessage(id, text(b?.text, 'text'));
    return { ok: true };
  }

  @Post('conversations/:id/action') @HttpCode(200)
  action(@Param('id') id: string, @Body() b: any) {
    return this.chats.opsAction(id, b || {});
  }

  /** Makes a fresh sandbox NDR and opens its chat, for demos and the walkthrough. */
  @Post('demo') @HttpCode(200)
  async demo(@Body() b: any) {
    if (!config.tmsKey) throw new BadRequestException('Set TMS_API_KEY first');
    const ndr = await this.tms.createSandboxNdr(config.tmsKey, {
      reason_code: text(b?.reason_code, 'reason_code', 40),
      language: text(b?.language, 'language', 10),
      customer_name: text(b?.customer_name || 'Demo Customer', 'customer_name', 60),
    });
    const made = await this.chats.start(ndr, config.tmsKey, 'demo');
    const c = await this.chats.get(made!.id);
    return { id: c.id, chat_token: c.chat_token };
  }
}
