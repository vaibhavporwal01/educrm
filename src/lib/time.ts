// IST formatting and office-hours maths. Shared by server and client.

export const TZ = "Asia/Kolkata";
const IST_OFFSET_MIN = 330;

export const STAGES = ["new", "contacted", "counselling", "applied", "enrolled"] as const;
export type Stage = (typeof STAGES)[number] | "lost";
export const STAGE_LABEL: Record<string, string> = {
  new: "New", contacted: "Contacted", counselling: "Counselling", applied: "Applied", enrolled: "Enrolled", lost: "Lost",
};
export const CHANNEL_LABEL: Record<string, string> = {
  whatsapp: "WhatsApp", sms: "SMS", email: "Email", call: "Call", video: "Video", webchat: "Web chat", walkin: "Walk-in", form: "Form", note: "Internal note",
};

function istParts(d: Date) {
  const t = new Date(d.getTime() + IST_OFFSET_MIN * 60000);
  return { y: t.getUTCFullYear(), m: t.getUTCMonth(), day: t.getUTCDate(), dow: t.getUTCDay(), h: t.getUTCHours(), min: t.getUTCMinutes() };
}

export function istDayKey(d: Date): string {
  const p = istParts(d);
  return `${p.y}-${p.m}-${p.day}`;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** 27 Dec 2026 */
export function fmtDate(d: Date): string {
  const p = istParts(d);
  return `${p.day} ${MONTHS[p.m]} ${p.y}`;
}

/** 15:41 */
export function fmtTime24(d: Date): string {
  const p = istParts(d);
  return `${String(p.h).padStart(2, "0")}:${String(p.min).padStart(2, "0")}`;
}

/** 4:30 PM */
export function fmtTime12(d: Date): string {
  const p = istParts(d);
  const h = p.h % 12 || 12;
  return `${h}:${String(p.min).padStart(2, "0")} ${p.h < 12 ? "AM" : "PM"}`;
}

export function dayLabel(d: Date, now = new Date()): string {
  const k = istDayKey(d);
  if (k === istDayKey(now)) return "Today";
  if (k === istDayKey(new Date(now.getTime() - 86400000))) return "Yesterday";
  if (k === istDayKey(new Date(now.getTime() + 86400000))) return "Tomorrow";
  const p = istParts(d), n = istParts(now);
  return p.y === n.y ? `${p.day} ${MONTHS[p.m]}` : fmtDate(d);
}

/** "Today 15:46", "Yesterday 12:03", "24 Dec" */
export function fmtWhen(d: Date, now = new Date()): string {
  const l = dayLabel(d, now);
  return l === "Today" || l === "Yesterday" || l === "Tomorrow" ? `${l} ${fmtTime24(d)}` : l;
}

export function inOfficeHours(d: Date): boolean {
  const p = istParts(d);
  const mins = p.h * 60 + p.min;
  return p.dow !== 0 && mins >= 570 && mins < 1110;
}

/** When a reply is due: 15 office minutes after the student wrote. In reviewer mode the clock always runs. */
export function replyDueAt(waitingSince: Date, alwaysRun: boolean): Date {
  if (alwaysRun) return new Date(waitingSince.getTime() + 15 * 60000);
  let t = new Date(waitingSince.getTime());
  let left = 15;
  for (let i = 0; i < 60 * 24 * 8 && left > 0; i++) {
    if (inOfficeHours(t)) left--;
    t = new Date(t.getTime() + 60000);
  }
  return t;
}

export function fmtINR(n: number): string {
  return "\u20B9" + new Intl.NumberFormat("en-IN").format(n);
}

export function minutesBetween(a: Date, b: Date): number {
  return Math.round((b.getTime() - a.getTime()) / 60000);
}

export function fmtDuration(mins: number): string {
  const m = Math.abs(mins);
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h} h ${m % 60 ? (m % 60) + " min" : ""}`.trim();
  const d = Math.floor(h / 24);
  return `${d} day${d === 1 ? "" : "s"}`;
}
