import { Slot } from '../clock';

export type Lang = 'en' | 'hinglish' | 'hi' | 'ta';

export interface Address {
  line1?: string;
  landmark?: string;
  pincode?: string;
}

/** Questions we answer from the shipment's own data. "other" is one we have no data for. */
export type Question = 'status' | 'amount' | 'item' | 'who' | 'address' | 'other' | 'greeting' | 'thanks';

/** What one customer message means. Produced by rules.ts or, for unclear messages, gemini.ts. */
export interface Understanding {
  source: 'rules' | 'gemini';
  language: Lang | null; // null = cannot tell, keep the current one
  optOut?: boolean;
  abuse?: boolean;
  discount?: boolean; // asks for a discount, refund or freebie
  yes?: boolean;
  no?: boolean;
  wants?: boolean; // wants the parcel, no day given
  date?: string; // YYYY-MM-DD as asked, not yet checked
  slot?: Slot;
  prepaid?: boolean;
  refuse?: boolean;
  notOrdered?: boolean;
  human?: boolean;
  question?: Question;
  offTopic?: boolean;
  address?: Address & { badPincode?: string };
  addressWrong?: boolean; // says the address is wrong but has not given one
  noLandmark?: boolean;
}

export interface Draft {
  reattempt?: { date: string; slot: Slot };
  address?: Address;
  prepaid?: boolean;
  rto?: 'not_ordered' | 'refused';
}

export type Phase = 'open' | 'confirming' | 'done' | 'closed' | 'opted_out';

export interface AgentState {
  phase: Phase;
  draft: Draft;
  misses: number; // messages in a row we did not understand
  pinFails: number;
  landmarkAsked?: boolean;
  written: string[]; // action types already in the TMS
  booked?: { date: string; slot: Slot };
}

export const newState = (): AgentState => ({ phase: 'open', draft: {}, misses: 0, pinFails: 0, written: [] });

export type Write =
  | { action: 'reattempt'; payload: { date: string; slot: Slot; note: string } }
  | { action: 'address'; payload: { line1: string; landmark: string; city: string; pincode: string } }
  | { action: 'payment-mode'; payload: { mode: 'prepaid' } }
  | { action: 'rto'; payload: { reason: string } }
  | { action: 'opt-out'; payload: Record<string, never> };

export interface Ndr {
  ndr_id: string;
  awb: string;
  brand: string;
  reason_code: string;
  courier_remark?: string;
  attempt_no?: number;
  attempted_at?: string;
  payment_mode?: string;
  cod_amount?: number;
  customer: { name?: string; phone?: string; preferred_language?: string | null };
  address: { line1?: string; landmark?: string; city?: string; pincode?: string };
  items?: { name?: string; qty?: number }[];
}
