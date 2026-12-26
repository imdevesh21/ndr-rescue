import { Injectable } from '@nestjs/common';
import { KnownPii, mask } from './agent/mask';
import { now } from './clock';
import { DbService } from './db.service';

export interface Ref {
  id: string | null;
  tenant: string;
  awb: string;
}

/** The per-shipment story: what was said, understood, confirmed and written. Always masked. */
@Injectable()
export class TimelineService {
  constructor(private readonly db: DbService) {}

  async add(c: Ref, actor: string, kind: string, summary: string, known: KnownPii = {}) {
    await this.db.all(
      'insert into timeline (tenant, awb, conversation_id, actor, kind, summary, at) values ($1,$2,$3,$4,$5,$6,$7)',
      c.tenant, c.awb, c.id, actor, kind, mask(summary, known).slice(0, 500), now(),
    );
  }

  forShipment(tenant: string, awb: string) {
    return this.db.all('select id, actor, kind, summary, at from timeline where tenant=$1 and awb=$2 order by id', tenant, awb);
  }
}
