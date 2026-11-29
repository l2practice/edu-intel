import type { LegalEvent, Reminder, ReminderRule } from "./schemas";
import { addDays, vnWallToUtc } from "./time";

/** Reminders fire at 07:00 Vietnam time on the target calendar day. */
export const REMINDER_HOUR_VN = 7;

/** Idempotency key: owner + event + offset + channel. Firestore-safe (no "/"). */
export function reminderKey(uid: string, eventId: string, offsetDays: number, channel: string): string {
  return `rem_${uid}_${eventId}_${offsetDays}_${channel}`.replace(/[^A-Za-z0-9_-]/g, "-");
}

/** Only events with evidence that need no owner review produce reminders. */
export function isRemindable(e: Pick<LegalEvent, "verification" | "needsOwnerReview" | "evidenceIds">): boolean {
  if (e.needsOwnerReview) return false;
  if (e.evidenceIds.length === 0) return false;
  return e.verification === "source_stated" || e.verification === "owner_confirmed";
}

export function desiredReminders(event: LegalEvent, rule: ReminderRule): Reminder[] {
  if (!rule.enabled || !rule.eventTypes.includes(event.type) || !isRemindable(event)) return [];
  const out: Reminder[] = [];
  for (const offset of [...new Set(rule.offsetsDays)].sort((a, b) => b - a)) {
    const day = addDays(event.date, -offset);
    const [y, m, d] = day.split("-").map(Number) as [number, number, number];
    for (const channel of rule.channels) {
      out.push({
        id: reminderKey(rule.uid, event.id, offset, channel),
        uid: rule.uid,
        eventId: event.id,
        itemId: event.itemId,
        offsetDays: offset,
        channel,
        fireAt: vnWallToUtc(y, m, d, REMINDER_HOUR_VN),
        eventDate: event.date,
        status: "pending",
        deliveredAt: null,
        late: false,
      });
    }
  }
  return out;
}

export interface ReminderPlan {
  create: Reminder[];
  /** Pending reminders whose fireAt/eventDate changed (e.g. after an amendment). */
  update: Reminder[];
  /** Pending reminders no longer wanted (event removed/changed/unconfirmed). */
  cancel: string[];
}

/**
 * Diff the desired set against existing reminders for one event. Delivered reminders are
 * never re-created (idempotent), so recomputing after an amendment can't double-notify for
 * the same key; a moved date produces an update of the still-pending key.
 */
export function planReminders(desired: Reminder[], existing: Reminder[], now?: Date): ReminderPlan {
  const ex = new Map(existing.map((r) => [r.id, r]));
  const want = new Map(desired.map((r) => [r.id, r]));
  const plan: ReminderPlan = { create: [], update: [], cancel: [] };
  for (const [id, r] of want) {
    const cur = ex.get(id);
    // A reminder whose time already passed when it is first created was not "missed" by an
    // outage — the document simply arrived late. Don't create it (catch-up is for outages).
    if (!cur) {
      if (!now || Date.parse(r.fireAt) >= now.getTime()) plan.create.push(r);
    }
    else if (cur.status === "pending" && (cur.fireAt !== r.fireAt || cur.eventDate !== r.eventDate)) plan.update.push({ ...cur, fireAt: r.fireAt, eventDate: r.eventDate });
    else if (cur.status === "cancelled") plan.update.push({ ...r });
  }
  for (const [id, r] of ex) if (!want.has(id) && r.status === "pending") plan.cancel.push(id);
  return plan;
}

/**
 * Due reminders at `now`. After an outage we catch up missed ones, but only while the event
 * itself has not passed (a "7 days before" reminder delivered after the effective date is
 * noise); those are delivered once and flagged late.
 */
export function dueReminders(pending: Reminder[], now: Date): Reminder[] {
  const nowMs = now.getTime();
  const out: Reminder[] = [];
  // Group by event: if several offsets were missed, deliver only the most recent one.
  const byEvent = new Map<string, Reminder[]>();
  for (const r of pending) {
    if (r.status !== "pending" || Date.parse(r.fireAt) > nowMs) continue;
    const list = byEvent.get(`${r.eventId}|${r.channel}`) ?? [];
    list.push(r);
    byEvent.set(`${r.eventId}|${r.channel}`, list);
  }
  for (const list of byEvent.values()) {
    list.sort((a, b) => Date.parse(b.fireAt) - Date.parse(a.fireAt));
    const latest = list[0]!;
    const [y, m, d] = latest.eventDate.split("-").map(Number) as [number, number, number];
    const eventEnd = Date.parse(vnWallToUtc(y, m, d, 23, 59, 59));
    const late = nowMs - Date.parse(latest.fireAt) > 6 * 3_600_000;
    if (nowMs <= eventEnd) out.push({ ...latest, late });
  }
  return out;
}

/** Older missed reminders superseded by a more recent due one: mark cancelled, not delivered. */
export function supersededReminders(pending: Reminder[], delivered: Reminder[], now: Date): string[] {
  const deliveredIds = new Set(delivered.map((d) => d.id));
  const deliveredEvents = new Set(delivered.map((d) => `${d.eventId}|${d.channel}`));
  return pending
    .filter((r) => r.status === "pending" && Date.parse(r.fireAt) <= now.getTime() && !deliveredIds.has(r.id))
    .filter((r) => {
      const [y, m, d] = r.eventDate.split("-").map(Number) as [number, number, number];
      const passed = now.getTime() > Date.parse(vnWallToUtc(y, m, d, 23, 59, 59));
      return passed || deliveredEvents.has(`${r.eventId}|${r.channel}`);
    })
    .map((r) => r.id);
}
