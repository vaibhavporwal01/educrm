// npm run seed. Repeatable: fixed random seed and fixed ids. Keeps devices, networks, sessions and the access register.
import "./load-env";
import crypto from "node:crypto";
import postgres from "postgres";
import { prepareContact } from "../src/lib/contacts";
import { hashPassword } from "../src/lib/password";
import { sealText } from "../src/lib/seal";
import { snapshotPersonas } from "../src/lib/demo";

const url = process.env.DATABASE_URL;
const pw = process.env.DEMO_PASSWORD;
if (!url) { console.error("DATABASE_URL is not set."); process.exit(1); }
if (!pw) { console.error("DEMO_PASSWORD is not set. The seed uses it for every demo account."); process.exit(1); }
const sql = postgres(url, { prepare: false, max: 1, onnotice: () => {} });

// ---------- deterministic helpers ----------
function mulberry32(a: number) {
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rnd = mulberry32(26);
const pick = <T,>(xs: readonly T[]) => xs[Math.floor(rnd() * xs.length)];
function weighted<K extends string>(d: Record<K, number>): K {
  const keys = Object.keys(d) as K[];
  const total = keys.reduce((a, k) => a + d[k], 0);
  let x = rnd() * total;
  for (const k of keys) { x -= d[k]; if (x <= 0) return k; }
  return keys[keys.length - 1];
}
function gauss() { let u = 0, v = 0; while (!u) u = rnd(); while (!v) v = rnd(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); }
const lognorm = (mu: number, s: number) => Math.exp(mu + s * gauss());
const expo = (mean: number) => -Math.log(1 - rnd()) * mean;
const sig = (x: number) => 1 / (1 + Math.exp(-x));
function uid(name: string) {
  const h = crypto.createHash("sha256").update("educrm:" + name).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}
const MIN = 60000, HOUR = 3600000, DAY = 86400000;
const IST = 330 * MIN;
const now = Date.now();
/** A Date for IST wall time on the day `daysAgo` before today. */
function istAt(daysAgo: number, h: number, m: number) {
  const t = new Date(now + IST);
  const base = Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), t.getUTCDate()) - daysAgo * DAY;
  return new Date(base + h * HOUR + m * MIN - IST);
}
function istHourOf(d: Date) { const t = new Date(d.getTime() + IST); return { dow: t.getUTCDay(), h: t.getUTCHours(), m: t.getUTCMinutes() }; }

// ---------- staff ----------
const TEAMS = [{ id: uid("team-north"), name: "Team North" }, { id: uid("team-south"), name: "Team South" }];
type Staff = { key: string; name: string; email: string; role: "manager" | "lead" | "counsellor"; team: number | null; languages: string[] };
const STAFF: Staff[] = [
  { key: "sunil", name: "Sunil Batra", email: "sunil@example.com", role: "manager", team: null, languages: ["English", "Hindi"] },
  { key: "arjun", name: "Arjun Mehta", email: "arjun@example.com", role: "lead", team: 0, languages: ["English", "Hindi"] },
  { key: "kavita", name: "Kavita Iyer", email: "kavita@example.com", role: "lead", team: 1, languages: ["English", "Hindi", "Malayalam"] },
  { key: "priya", name: "Priya Nair", email: "priya@example.com", role: "counsellor", team: 0, languages: ["English", "Hindi"] },
  { key: "rahul", name: "Rahul Verma", email: "rahul@example.com", role: "counsellor", team: 0, languages: ["Hindi", "English"] },
  { key: "nisha", name: "Nisha Rao", email: "nisha@example.com", role: "counsellor", team: 0, languages: ["English", "Marathi"] },
  { key: "imran", name: "Imran Khan", email: "imran@example.com", role: "counsellor", team: 1, languages: ["English", "Hindi"] },
  { key: "kavya", name: "Kavya Menon", email: "kavya@example.com", role: "counsellor", team: 1, languages: ["English", "Malayalam"] },
  { key: "aditya", name: "Aditya Bose", email: "aditya@example.com", role: "counsellor", team: 1, languages: ["English", "Bengali"] },
];
const staffId = (k: string) => uid("user-" + k);
const counsellors = STAFF.filter((s) => s.role === "counsellor");

// ---------- sample-data patterns: courses, cities, names, message templates ----------
const SRC = { "Enquiry form": 28, WhatsApp: 24, "Walk-in": 15, Call: 14, Email: 9, "Web chat": 8, SMS: 2 };
const LIFT: Record<string, number> = { "Walk-in": 0.55, WhatsApp: 0.2, Call: 0.1, "Enquiry form": 0, "Web chat": -0.1, Email: -0.2, SMS: -0.4 };
const CRS = { "MBA Finance": 24, "B.Tech CSE": 20, BBA: 15, "MBA Marketing": 12, BCA: 11, MCA: 8, "MBA HR": 6, "B.Tech ECE": 4 };
const REAS = { "Fee too high": 30, "Chose another college": 24, "No response": 20, "Not eligible": 10, Location: 9, "Not interested": 7 };
const HR = { 9: 5, 10: 9, 11: 12, 12: 10, 13: 6, 14: 7, 15: 9, 16: 10, 17: 12, 18: 13, 19: 11, 20: 9, 21: 6, 22: 3 } as Record<string, number>;
const LANG = { Hindi: 45, English: 40, Marathi: 6, Bengali: 5, Malayalam: 4 };
const STAGES = ["new", "contacted", "counselling", "applied", "enrolled"] as const;
const SRC_CHANNEL: Record<string, string> = { "Enquiry form": "form", WhatsApp: "whatsapp", "Walk-in": "walkin", Call: "call", Email: "email", "Web chat": "webchat", SMS: "sms" };

type Gen = { at: Date; src: string; course: string; first: number; reach: number; lost: boolean; reason: string | null; days: number[] };
function build(n = 480): Gen[] {
  const out: Gen[] = [];
  for (let i = 0; i < n; i++) {
    let day: Date;
    for (;;) {
      const d = Math.floor(90 * (1 - rnd()));
      day = istAt(d, 0, 0);
      const dow = istHourOf(new Date(day.getTime() + 12 * HOUR)).dow;
      if (dow !== 0 || rnd() < 0.35) break;
    }
    let at = new Date(day.getTime() + Number(weighted(HR)) * HOUR + Math.floor(rnd() * 60) * MIN);
    if (at.getTime() > now - 30 * MIN) at = new Date(at.getTime() - DAY);
    const s = weighted(SRC);
    const t0 = istHourOf(at);
    const office = t0.dow !== 0 && t0.h * 60 + t0.m >= 570 && t0.h * 60 + t0.m < 1110;
    const m = s === "Walk-in" ? 2 : office ? lognorm(2.6, 0.9) : lognorm(5.6, 0.7);
    const sp = m <= 15 ? 0.55 : m <= 60 ? 0.2 : m <= 240 ? -0.15 : -0.5;
    const age = (now - at.getTime()) / DAY;
    const z = LIFT[s] + sp;
    let reach = 1, t = 0;
    const w = [0];
    for (const [base, g] of [[1.45, 1], [0.55, 6], [-0.05, 9], [0.35, 8]] as const) {
      t += base !== 1.45 ? expo(g) : m / 1440;
      if (rnd() < sig(base + z) && t <= age) { reach++; w.push(t); } else break;
    }
    const lost = reach < 5 && rnd() < Math.min(0.92, age / 26);
    out.push({ at, src: s, course: weighted(CRS), first: m, reach, lost, reason: lost ? weighted(REAS) : null, days: w });
  }
  return out;
}

// ---------- words ----------
const FIRST = ["Aditi", "Ananya", "Arjun", "Ayaan", "Bhavya", "Chirag", "Diya", "Dhruv", "Esha", "Farhan", "Gauri", "Harsh", "Ira", "Ishaan", "Jiya", "Kabir", "Kavya", "Krish", "Lakshmi", "Manav", "Meher", "Mohit", "Naina", "Neel", "Ojas", "Pari", "Pranav", "Riya", "Rohit", "Saanvi", "Samar", "Shreya", "Tanish", "Tara", "Uday", "Vanya", "Varun", "Yash", "Zoya", "Nikhil", "Pooja", "Sneha", "Aman", "Karan", "Simran", "Rahul", "Anjali", "Vikram", "Nandini", "Siddharth", "Leela", "Tanvi", "Harshita", "Nikita", "Dev", "Ritika", "Aryan", "Kritika", "Sahil", "Megha"];
const LAST = ["Sharma", "Verma", "Gupta", "Singh", "Patel", "Reddy", "Iyer", "Nair", "Menon", "Das", "Bose", "Chatterjee", "Kulkarni", "Deshmukh", "Joshi", "Pillai", "Khan", "Ali", "Thomas", "Fernandes", "Malhotra", "Kapoor", "Mehra", "Saxena", "Agarwal", "Bansal", "Chauhan", "Yadav", "Mishra", "Pandey", "Rao", "Shetty", "Ghosh", "Mukherjee", "Sethi", "Arora", "Bhatia", "Vyas", "Roy", "Qureshi"];
const CITY = ["Gurgaon", "Delhi", "Noida", "Faridabad", "Rewari", "Jaipur", "Lucknow", "Chandigarh", "Pune", "Mumbai", "Kolkata", "Kochi", "Indore", "Dehradun", "Panipat", "Rohtak"];
const BEST = ["After 5 PM", "Morning", "Any time", "After 7 PM", "Lunch time"];

function exam(course: string) {
  if (course.startsWith("MBA")) return `CAT ${60 + Math.floor(rnd() * 39)} percentile`;
  if (course.startsWith("B.Tech")) return `JEE Main ${55 + Math.floor(rnd() * 44)} percentile`;
  if (course === "MCA") return `BCA, ${(6 + rnd() * 3.5).toFixed(1)} CGPA`;
  return `Class 12, ${58 + Math.floor(rnd() * 40)}%`;
}

type Lang = "en" | "hinglish" | "hi";
const FIRST_IN: Record<Lang, string[]> = {
  en: ["Hi, I want details about the {c} program. What is the fee?", "Hello, is admission open for {c} 2027?", "Please share the {c} brochure and fee structure.", "What is the eligibility for {c}? I have my results soon.", "Do you have hostel facility for {c} students?", "I would like to know about placements for {c}."],
  hinglish: ["Hello sir, {c} ki fees kitni hai?", "{c} me admission ka process kya hai?", "Ma'am {c} ke liye hostel milega kya?", "Mujhe {c} ke baare me jaankari chahiye.", "{c} ki placement kaisi hai last year?", "Scholarship milti hai kya {c} me?"],
  hi: ["नमस्ते, {c} की फीस कितनी है?", "{c} में दाखिला कैसे होगा?", "क्या {c} के लिए हॉस्टल है?", "मुझे {c} की जानकारी चाहिए।"],
};
const REPLY_OUT: Record<Lang, string[]> = {
  en: ["Hi, thanks for asking. I have sent the {c} fee structure. Can we talk on a call today?", "Hello, admissions for {c} 2027 are open. When is a good time to call you?", "Thanks for your interest in {c}. The brochure is on its way. I can answer any question on a call."],
  hinglish: ["Hi, {c} ki fee details bhej di hain. Aaj call par baat kar sakte hain?", "Namaste, {c} admission open hai. Aapko kab call karun?", "Thank you. Brochure bhej diya hai, koi sawal ho to bataiye."],
  hi: ["नमस्ते, {c} की फीस की जानकारी भेज दी है। क्या आज कॉल पर बात करें?", "धन्यवाद। ब्रोशर भेज दिया है। कोई सवाल हो तो बताइए।"],
};
const STAGE_IN: Record<string, Record<Lang, string[]>> = {
  contacted: { en: ["Thanks, I got the brochure. Can I visit the campus?", "Okay, please call me after 5 PM.", "Is there any entrance test?"], hinglish: ["Theek hai, 5 baje ke baad call kariye.", "Brochure mil gaya, campus visit kar sakte hain?", "Entrance test hota hai kya?"], hi: ["ठीक है, शाम को कॉल कीजिए।", "ब्रोशर मिल गया, धन्यवाद।"] },
  counselling: { en: ["Can I pay the fee in two parts?", "What scholarship can I get with my score?", "My parents want to talk to you about hostel safety."], hinglish: ["Fee do installments me de sakte hain kya?", "Mere score pe kitni scholarship milegi?", "Papa aapse hostel ke baare me baat karna chahte hain."], hi: ["क्या फीस दो किस्तों में दे सकते हैं?", "मेरे स्कोर पर कितनी छात्रवृत्ति मिलेगी?"] },
  applied: { en: ["I submitted the application form. What next?", "I have uploaded my marksheet.", "When will the offer letter come?"], hinglish: ["Form bhar diya hai, ab aage kya karna hai?", "Marksheet upload kar di hai.", "Offer letter kab tak aayega?"], hi: ["फॉर्म भर दिया है, अब आगे क्या करना है?", "मार्कशीट जमा कर दी है।"] },
  enrolled: { en: ["Fee paid. Thank you for all the help!", "Paid the first instalment today."], hinglish: ["Fee jama kar di, thank you ma'am!", "Pehli kisht bhar di hai."], hi: ["फीस जमा कर दी, धन्यवाद।"] },
};
const STAGE_OUT: Record<string, string[]> = {
  contacted: ["Shared the campus visit slots for Saturday.", "Sent the eligibility details and test dates.", "Called and explained the admission process."],
  counselling: ["Explained the instalment plan: ₹1,25,000 now and the rest in March.", "Shared the scholarship rules. Merit scholarship is up to 30%.", "Spoke with the parents about hostel and safety."],
  applied: ["Application received. Please upload the Class 12 marksheet.", "Documents checked. The offer letter comes in 3 working days."],
  enrolled: ["Welcome to Northfield! Orientation starts on 6 July 2027.", "Fee receipt sent. Classes start in July 2027."],
};
const CALL_NOTES = ["Discussed fees and hostel.", "Explained scholarship rules.", "Answered questions about placements.", "Parents joined the call. Positive.", "Wants to compare with another college.", "Asked to call back after exams."];
const LOST_OUT: Record<string, string> = {
  "Fee too high": "Shared the instalment plan once more. Student said the fee is too high.",
  "Chose another college": "Student joined another college. Wished them well.",
  "No response": "Tried three times on WhatsApp and calls. No response.",
  "Not eligible": "Score is below the cut-off for this program.",
  Location: "Student prefers a college closer to home.",
  "Not interested": "Student is no longer interested.",
};
function fill(t: string, c: string) { return t.replace(/\{c\}/g, c); }
function langFor(l: string): Lang { return l === "Hindi" ? (rnd() < 0.7 ? "hinglish" : "hi") : "en"; }

// ---------- build rows ----------
type StudentRow = Record<string, unknown> & { id: string; name: string };
type Ix = { id: string; student_id: string; channel: string; direction: string; author_user_id: string | null; body_redacted: string; meta: Record<string, unknown>; created_at: Date };

async function main() {
  console.log("Seeding...");
  const passwordHashes = STAFF.map(() => hashPassword(pw!));

  await sql.begin(async (tx) => {
    await tx`truncate students, contact_points, interactions, stage_history, follow_ups, documents, alerts, ai_cache, receipt_tokens, record_views, templates cascade`;
    for (const t of TEAMS) await tx`insert into teams (id, name) values (${t.id}, ${t.name}) on conflict (id) do update set name = excluded.name`;
    for (let i = 0; i < STAFF.length; i++) {
      const s = STAFF[i];
      await tx`insert into users (id, name, email, password_hash, role, team_id, languages, active, availability)
        values (${staffId(s.key)}, ${s.name}, ${s.email}, ${passwordHashes[i]}, ${s.role}, ${s.team === null ? null : TEAMS[s.team].id}, ${s.languages}, true, 'available')
        on conflict (id) do update set name = excluded.name, email = excluded.email, password_hash = excluded.password_hash, role = excluded.role,
          team_id = excluded.team_id, languages = excluded.languages, active = true, availability = 'available', failed_logins = 0, locked_until = null`;
    }
    const locals = [{ label: "Local development", cidr: "127.0.0.1/32" }, { label: "Local development", cidr: "::1/128" }];
    for (const n of locals) {
      const have = await tx`select 1 from office_networks where cidr = ${n.cidr}`;
      if (!have.length) await tx`insert into office_networks (label, cidr) values (${n.label}, ${n.cidr})`;
    }
  });

  const gens = build(480);
  const students: StudentRow[] = [];
  const contacts: Record<string, unknown>[] = [];
  const ixs: Ix[] = [];
  const history: Record<string, unknown>[] = [];
  const follows: Record<string, unknown>[] = [];
  const docs: Record<string, unknown>[] = [];
  const openCount: Record<string, number> = Object.fromEntries(counsellors.map((c) => [c.key, 0]));
  // Students still open when each new one arrived, for the assignment reason.
  const stillOpen: Record<string, number> = Object.fromEntries(counsellors.map((c) => [c.key, 0]));
  const usedPhones = new Set<string>();
  const phoneFor = (fixed?: string) => {
    if (fixed) { usedPhones.add(fixed); return fixed; }
    for (;;) { const p = "00000" + String(10000 + Math.floor(rnd() * 89999)); if (!usedPhones.has(p)) { usedPhones.add(p); return p; } }
  };
  let ixN = 0;
  const addIx = (sid: string, channel: string, direction: string, author: string | null, text: string, at: Date, meta: Record<string, unknown> = {}) => {
    if (at.getTime() > now) at = new Date(now - Math.floor(rnd() * 30) * MIN);
    const sealed = direction === "in" ? sealText(text) : { text, found: [] };
    for (const f of sealed.found) contacts.push({ student_id: sid, label: f.kind === "phone" ? "From a message" : "Email from a message", ...prepareContact(f.kind, f.value) });
    ixs.push({ id: uid(`ix-${ixN++}`), student_id: sid, channel, direction, author_user_id: author, body_redacted: sealed.text, meta, created_at: at });
  };

  // Shuffle-free order: older first. Personas use the first six slots and get their own story.
  for (let i = 0; i < gens.length; i++) {
    const g = gens[i];
    const id = uid(`student-${i}`);
    const language = weighted(LANG);
    const L = langFor(language);
    const first = pick(FIRST), last = pick(LAST);
    const name = `${first} ${last}`;
    const speakers = counsellors.filter((c) => c.languages.includes(language));
    const pool = speakers.length ? speakers : counsellors;
    pool.sort((a, b) => openCount[a.key] - openCount[b.key]);
    const owner = pool[0];
    openCount[owner.key]++;
    const ownerId = staffId(owner.key);
    const teamId = TEAMS[owner.team!].id;
    const stageIdx = g.reach - 1;
    const stage = g.lost ? "lost" : STAGES[stageIdx];
    const ageDays = (now - g.at.getTime()) / DAY;
    const interest = g.reach >= 4 ? "high" : g.reach === 3 ? pick(["high", "medium"]) : g.reach === 2 ? pick(["medium", "low", null]) : pick(["low", null, "medium"]);
    const under18 = g.course.startsWith("B") && rnd() < 0.15;
    const st: StudentRow = {
      id, name, course: g.course, language, city: pick(CITY), source: g.src, interest, stage, team_id: teamId, owner_id: ownerId,
      assigned_reason: `Speaks ${language}, ${stillOpen[owner.key]} open students`, consent_status: "given", consent_at: g.at,
      consent_channels: ["whatsapp", "sms", "email", "call"], notice_version: "2026-12", under_18: under18,
      guardian_name: under18 ? `${pick(["Rakesh", "Sunita", "Mahesh", "Anita", "Suresh", "Kiran"])} ${last}` : null,
      guardian_relation: under18 ? pick(["Father", "Mother"]) : null, preferred_channel: pick(["whatsapp", "whatsapp", "call", "email", "sms"]),
      best_time: pick(BEST), intake: "July 2027", last_exam: exam(g.course), lost_reason: g.reason, next_step: null, next_step_at: null,
      waiting_since: null, created_at: g.at, is_demo_persona: false,
    };
    students.push(st);
    if (stage !== "lost" && stage !== "enrolled") stillOpen[owner.key]++;

    const phone = phoneFor();
    contacts.push({ student_id: id, label: "Mobile", ...prepareContact("phone", phone) });
    if (rnd() < 0.55) contacts.push({ student_id: id, label: "Email", ...prepareContact("email", `${first}.${last}${Math.floor(rnd() * 90 + 10)}@example.com`.toLowerCase()) });
    if (under18) contacts.push({ student_id: id, label: st.guardian_relation as string, ...prepareContact("phone", phoneFor()) });

    // Timeline
    const ch0 = SRC_CHANNEL[g.src];
    const firstText = g.src === "Walk-in" ? `Walked in${rnd() < 0.5 ? " with family" : ""}. Asked about ${g.course} fees and hostel.`
      : g.src === "Call" ? `Called about ${g.course} admission.` : fill(pick(FIRST_IN[L]), g.course);
    addIx(id, ch0, "in", null, firstText, g.at, ch0 === "call" ? { duration_sec: 120 + Math.floor(rnd() * 400), outcome: "Connected" } : ch0 === "walkin" ? { where: "front desk" } : {});
    history.push({ student_id: id, from_stage: null, to_stage: "new", by_user: null, reason: null, at: g.at });
    if (g.src !== "Walk-in" && g.reach >= 2) {
      const replyCh = ch0 === "form" || ch0 === "email" ? pick(["whatsapp", "call", "email"]) : ch0 === "call" ? "whatsapp" : ch0;
      addIx(id, replyCh, "out", ownerId, replyCh === "call" ? pick(CALL_NOTES) : fill(pick(REPLY_OUT[L]), g.course), new Date(g.at.getTime() + g.first * MIN), replyCh === "call" ? { duration_sec: 90 + Math.floor(rnd() * 500), outcome: "Connected" } : {});
    } else if (g.src === "Walk-in") {
      addIx(id, "note", "internal", ownerId, `Met at the front desk. Shared the ${g.course} fee sheet.`, new Date(g.at.getTime() + 5 * MIN));
    }
    for (let k = 1; k < g.reach; k++) {
      const at = new Date(g.at.getTime() + g.days[k] * DAY + (k === 1 ? 30 * MIN : 0));
      const to = STAGES[k];
      history.push({ student_id: id, from_stage: STAGES[k - 1], to_stage: to, by_user: ownerId, reason: null, at });
      if (k >= 2 || rnd() < 0.5) addIx(id, pick(["whatsapp", "whatsapp", "sms", "email", "webchat"]), "in", null, pick(STAGE_IN[to][L]), new Date(at.getTime() - 2 * HOUR));
      if (to === "counselling" && rnd() < 0.3) addIx(id, "video", "out", ownerId, "Video counselling with the student and parents.", new Date(at.getTime() - HOUR), { duration_sec: 600 + Math.floor(rnd() * 900), outcome: "Connected" });
      else addIx(id, "call", "out", ownerId, pick(CALL_NOTES), new Date(at.getTime() - HOUR), { duration_sec: 120 + Math.floor(rnd() * 700), outcome: "Connected" });
      addIx(id, pick(["whatsapp", "email", "sms"]), "out", ownerId, pick(STAGE_OUT[to]), at);
    }
    if (g.lost) {
      const lastDay = g.days[g.days.length - 1];
      const at = new Date(Math.min(now - HOUR, g.at.getTime() + (lastDay + 3 + rnd() * 10) * DAY));
      if (g.reason === "No response") addIx(id, "call", "out", ownerId, "No answer.", new Date(at.getTime() - DAY), { duration_sec: 0, outcome: "No answer" });
      addIx(id, "note", "internal", ownerId, LOST_OUT[g.reason!], at);
      history.push({ student_id: id, from_stage: STAGES[stageIdx], to_stage: "lost", by_user: ownerId, reason: g.reason, at });
    }
    if (stage === "applied" || stage === "enrolled") {
      for (const [j, d] of ["Class 10 marksheet", "Class 12 marksheet", "ID proof", "Photo"].entries()) {
        docs.push({ student_id: id, name: d, status: stage === "enrolled" ? "checked" : j < 2 ? "received" : pick(["pending", "received"]), updated_by: ownerId, at: g.at });
      }
    }
    void ageDays;
  }

  // ---------- open work: about 30 waiting replies and 90 follow-ups ----------
  const active = students.filter((s) => s.stage !== "lost" && s.stage !== "enrolled");
  const recent = active.filter((s) => now - (s.created_at as Date).getTime() < 30 * DAY);
  const waiting = recent.slice(-30);
  waiting.forEach((s, j) => {
    const minsAgo = j % 4 === 0 ? 3 + Math.floor(rnd() * 10) : 16 + Math.floor(rnd() * 240);
    const at = new Date(now - minsAgo * MIN);
    const L = langFor(s.language as string);
    const st = (s.stage as string) === "new" ? "contacted" : (s.stage as string);
    const text = j % 7 === 3 ? `Please call my brother on 00000 ${String(60000 + j * 37)}. He decides about the fees.` : pick(STAGE_IN[st][L]);
    addIx(s.id, pick(["whatsapp", "whatsapp", "sms", "email", "webchat"]), "in", null, text, at);
    s.waiting_since = at;
  });
  const fuPool = active.filter((s) => !waiting.includes(s)).slice(-150);
  for (let j = 0; j < 90 && j < fuPool.length; j++) {
    const s = fuPool[j];
    const offset = j < 6 ? -(1 + rnd() * 20) * HOUR : j < 30 ? rnd() * 30 * HOUR : (1 + rnd() * 6) * DAY;
    const what = pick(["Call to discuss scholarship", "Share placement report", "Collect Class 12 marksheet", "Confirm campus visit", "Explain instalment plan", "Call after the exam"]);
    const channel = what.startsWith("Call") ? "call" : pick(["whatsapp", "email", "call"]);
    // Follow-ups land inside office hours: 10:00 to 18:00 IST, Monday to Saturday.
    let due = new Date(now + offset);
    const t = istHourOf(due);
    const daysAgo = -Math.round((due.getTime() + IST - (now + IST)) / DAY);
    if (t.h < 10 || t.h >= 18) due = istAt(t.h < 10 ? daysAgo : daysAgo - 1, 10 + Math.floor(rnd() * 8), [0, 15, 30, 45][Math.floor(rnd() * 4)]);
    if (istHourOf(due).dow === 0) due = new Date(due.getTime() + DAY);
    follows.push({ id: uid(`fu-${j}`), student_id: s.id, owner_id: s.owner_id, due_at: due, what, channel, done_at: null });
    s.next_step = what; s.next_step_at = due;
  }

  // ---------- demo personas: Priya's desk from the reference ----------
  const priya = staffId("priya");
  const north = TEAMS[0].id;
  const persona = (i: number, p: Partial<StudentRow> & { name: string }, phone: string, email?: string) => {
    const s = students[i];
    const old = s.id;
    for (let k = ixs.length - 1; k >= 0; k--) if (ixs[k].student_id === old) ixs.splice(k, 1);
    for (let k = contacts.length - 1; k >= 0; k--) if (contacts[k].student_id === old) contacts.splice(k, 1);
    for (let k = history.length - 1; k >= 0; k--) if (history[k].student_id === old) history.splice(k, 1);
    for (let k = follows.length - 1; k >= 0; k--) if (follows[k].student_id === old) follows.splice(k, 1);
    for (let k = docs.length - 1; k >= 0; k--) if (docs[k].student_id === old) docs.splice(k, 1);
    Object.assign(s, { owner_id: priya, team_id: north, is_demo_persona: true, lost_reason: null, waiting_since: null, next_step: null, next_step_at: null, under_18: false, guardian_name: null, guardian_relation: null }, p);
    contacts.push({ student_id: s.id, label: "Mobile", ...prepareContact("phone", phoneFor(phone)) });
    if (email) contacts.push({ student_id: s.id, label: "Email", ...prepareContact("email", email) });
    return s;
  };
  const hist = (s: StudentRow, stages: string[], start: Date) => {
    stages.forEach((to, k) => history.push({ student_id: s.id, from_stage: k ? stages[k - 1] : null, to_stage: to, by_user: k ? priya : null, reason: null, at: new Date(start.getTime() + k * 2 * HOUR) }));
  };

  // Aarav Sethi
  const aaravStart = istAt(1, 11, 20);
  const aarav = persona(0, { name: "Aarav Sethi", course: "MBA Finance", language: "Hindi", city: "Gurgaon", source: "Walk-in", interest: "high", stage: "counselling",
    created_at: aaravStart, consent_at: aaravStart, last_exam: "CAT 84 percentile", assigned_reason: "Speaks Hindi, front desk walk-in", next_step: "Fill the scholarship form with him on a call." }, "0000052210", "aarav.sethi@example.com");
  hist(aarav, ["new", "contacted", "counselling"], aaravStart);
  addIx(aarav.id, "walkin", "in", null, "Wants fee details and hostel photos before applying.", aaravStart, { with: "his father", where: "front desk" });
  addIx(aarav.id, "email", "out", priya, "Fee structure 2027 and hostel guide sent.", istAt(1, 11, 52), { subject: "Fee structure 2027" });
  addIx(aarav.id, "call", "out", priya, "Fee is fine. Needs a scholarship to say yes to his family.", istAt(1, 17, 5), { duration_sec: 362, outcome: "Connected" });
  const aaravWa = new Date(now - 27 * MIN);
  addIx(aarav.id, "whatsapp", "in", null, "Ma'am scholarship form kab tak bharna hai? Papa ka number bhi le lijiye, 00000 48874", aaravWa);
  addIx(aarav.id, "sms", "in", null, "मैंने व्हाट्सऐप पर भी मैसेज किया है।", new Date(now - 24 * MIN));
  // The father's number came in sealed; label it.
  const fatherCp = contacts.findLast((c) => c.student_id === aarav.id && c.label === "From a message");
  if (fatherCp) fatherCp.label = "Father";
  aarav.waiting_since = aaravWa;
  const next5 = (() => { const t = istAt(0, 17, 0); return t.getTime() > now ? t : istAt(-1, 17, 0); })();
  aarav.next_step_at = next5;
  follows.push({ id: uid("fu-aarav"), student_id: aarav.id, owner_id: priya, due_at: next5, what: "Fill scholarship form together", channel: "call", done_at: null });

  // Meera Kulkarni
  const meeraStart = new Date(now - 12 * DAY);
  const meera = persona(1, { name: "Meera Kulkarni", course: "BBA", language: "Marathi", city: "Pune", source: "WhatsApp", interest: "high", stage: "applied", created_at: meeraStart, consent_at: meeraStart, last_exam: "Class 12, 88%", next_step: "Explain part payment" }, "0000037645", "meera.k@example.com");
  hist(meera, ["new", "contacted", "counselling", "applied"], meeraStart);
  addIx(meera.id, "whatsapp", "in", null, "Hi, I want to apply for BBA 2027. Is there an entrance test?", meeraStart);
  addIx(meera.id, "whatsapp", "out", priya, "Hi Meera, no entrance test for BBA. Admission is on Class 12 marks. I have sent the form.", new Date(meeraStart.getTime() + 8 * MIN));
  addIx(meera.id, "call", "out", priya, "Discussed the course and hostel. She will apply this week.", new Date(meeraStart.getTime() + 3 * DAY), { duration_sec: 540, outcome: "Connected" });
  addIx(meera.id, "email", "in", null, "I have submitted the application form.", new Date(now - 2 * DAY));
  const meeraAt = new Date(now - 11 * MIN);
  addIx(meera.id, "whatsapp", "in", null, "Can I pay the fee in two parts?", meeraAt);
  meera.waiting_since = meeraAt;
  for (const d of ["Class 10 marksheet", "Class 12 marksheet", "ID proof", "Photo"]) docs.push({ student_id: meera.id, name: d, status: d.startsWith("Class") ? "received" : "pending", updated_by: priya, at: meeraStart });

  // Rohan Das
  const rohanStart = new Date(now - 5 * DAY);
  const rohan = persona(2, { name: "Rohan Das", course: "B.Tech CSE", language: "English", city: "Kolkata", source: "Enquiry form", interest: "medium", stage: "contacted", created_at: rohanStart, consent_at: rohanStart, last_exam: "JEE Main pending", next_step: "Call after his exam" }, "0000071018");
  hist(rohan, ["new", "contacted"], rohanStart);
  addIx(rohan.id, "form", "in", null, "Interested in B.Tech CSE. Please call after my exam.", rohanStart);
  addIx(rohan.id, "call", "out", priya, "Exam this week. Asked for a call after his exam.", new Date(rohanStart.getTime() + 20 * MIN), { duration_sec: 180, outcome: "Connected" });
  const rohanCall = new Date(Math.ceil((now + 35 * MIN) / (10 * MIN)) * 10 * MIN);
  rohan.next_step_at = rohanCall;
  follows.push({ id: uid("fu-rohan"), student_id: rohan.id, owner_id: priya, due_at: rohanCall, what: "Asked for a call after his exam", channel: "call", done_at: null });

  // Isha Pillai
  const ishaAt = new Date(now - 40 * MIN);
  const isha = persona(3, { name: "Isha Pillai", course: "MBA Finance", language: "English", city: "Kochi", source: "Enquiry form", interest: "medium", stage: "new", created_at: ishaAt, consent_at: ishaAt, last_exam: "CAT 78 percentile", next_step: "First reply" }, "0000044392", "isha.pillai@example.com");
  hist(isha, ["new"], ishaAt);
  addIx(isha.id, "form", "in", null, "Please share MBA Finance fees and scholarship details.", ishaAt);

  // Kabir Anand
  const kabirAt = new Date(now - 70 * MIN);
  const kabir = persona(4, { name: "Kabir Anand", course: "BCA", language: "Hindi", city: "Rewari", source: "Call", interest: null, stage: "new", created_at: kabirAt, consent_at: kabirAt, last_exam: "Class 12, 71%", next_step: "Call back" }, "0000058771");
  hist(kabir, ["new"], kabirAt);
  addIx(kabir.id, "call", "in", null, "Missed call.", kabirAt, { missed: true, duration_sec: 0 });

  // Sana Qureshi
  const sanaStart = new Date(now - 20 * DAY);
  const sana = persona(5, { name: "Sana Qureshi", course: "MBA Marketing", language: "Hindi", city: "Lucknow", source: "Email", interest: "high", stage: "applied", created_at: sanaStart, consent_at: sanaStart, last_exam: "CAT 81 percentile", next_step: "Collect marksheet" }, "0000029504", "sana.q@example.com");
  hist(sana, ["new", "contacted", "counselling", "applied"], sanaStart);
  addIx(sana.id, "email", "in", null, "I would like to know about MBA Marketing placements.", sanaStart);
  addIx(sana.id, "email", "out", priya, "Sent the placement report and fee structure.", new Date(sanaStart.getTime() + 25 * MIN));
  addIx(sana.id, "video", "out", priya, "Video counselling with Sana and her mother.", new Date(sanaStart.getTime() + 4 * DAY), { duration_sec: 1260, outcome: "Connected" });
  addIx(sana.id, "email", "in", null, "Application done. Marksheet aa jayegi next week.", new Date(now - DAY));
  const sanaFu = istAt(-1, 11, 0);
  sana.next_step_at = sanaFu;
  follows.push({ id: uid("fu-sana"), student_id: sana.id, owner_id: priya, due_at: sanaFu, what: "Marksheet still pending", channel: "email", done_at: null });
  for (const d of ["Class 10 marksheet", "Class 12 marksheet", "ID proof", "Photo"]) docs.push({ student_id: sana.id, name: d, status: d === "Class 12 marksheet" || d === "Photo" ? "pending" : "received", updated_by: priya, at: sanaStart });

  // Two waiting for the lead: no counsellor assigned yet.
  for (const [i, nm, lang, course, src, mins] of [[6, "Farhan Ali", "Hindi", "BCA", "WhatsApp", 8], [7, "Leela Thomas", "English", "MBA HR", "Enquiry form", 3]] as const) {
    const s = students[i];
    for (let k = ixs.length - 1; k >= 0; k--) if (ixs[k].student_id === s.id) ixs.splice(k, 1);
    for (let k = history.length - 1; k >= 0; k--) if (history[k].student_id === s.id) history.splice(k, 1);
    for (let k = follows.length - 1; k >= 0; k--) if (follows[k].student_id === s.id) follows.splice(k, 1);
    for (let k = docs.length - 1; k >= 0; k--) if (docs[k].student_id === s.id) docs.splice(k, 1);
    const at = new Date(now - mins * MIN);
    Object.assign(s, { name: nm, language: lang, course, source: src, stage: "new", owner_id: null, team_id: north, assigned_reason: null, created_at: at, consent_at: at, waiting_since: at, lost_reason: null, interest: null, next_step: null, next_step_at: null });
    history.push({ student_id: s.id, from_stage: null, to_stage: "new", by_user: null, reason: null, at });
    addIx(s.id, SRC_CHANNEL[src], "in", null, src === "WhatsApp" ? "BCA ki fees aur hostel ke baare me batao." : "Please share MBA HR details.", at);
  }

  // last contact per student
  const lastBy = new Map<string, Ix>();
  for (const x of ixs) { if (x.channel === "note") continue; const p = lastBy.get(x.student_id); if (!p || p.created_at < x.created_at) lastBy.set(x.student_id, x); }
  for (const s of students) { const l = lastBy.get(s.id); s.last_contact_at = l?.created_at ?? null; s.last_contact_channel = l?.channel ?? null; }

  // ---------- write ----------
  const chunk = async <T extends Record<string, unknown>>(table: string, rows: T[], size = 400) => {
    for (let i = 0; i < rows.length; i += size) {
      const part = rows.slice(i, i + size);
      await sql`insert into ${sql(table)} ${sql(part as never, Object.keys(part[0]) as never)}`;
    }
  };
  const studentCols = Object.keys(students[0]);
  await chunk("students", students.map((s) => Object.fromEntries(studentCols.map((k) => [k, s[k] ?? null]))));
  await chunk("contact_points", contacts);
  await chunk("interactions", ixs.map((x) => ({ ...x, meta: sql.json(x.meta as never) })) as never);
  await chunk("stage_history", history);
  await chunk("follow_ups", follows);
  if (docs.length) await chunk("documents", docs);

  const templates = [
    { name: "Fee structure", channel: "whatsapp", language: "English", body: "Hi {name}, here is the fee structure for {course}. Reply here if you have any question." },
    { name: "Fee structure", channel: "whatsapp", language: "Hindi", body: "Namaste {name}, {course} ki fee details yahan hain. Koi sawal ho to reply kijiye." },
    { name: "Call back", channel: "whatsapp", language: "English", body: "Hi {name}, I tried calling you about {course}. When is a good time to talk?" },
    { name: "Campus visit", channel: "whatsapp", language: "English", body: "Hi {name}, campus visits run Monday to Saturday, 10 AM to 4 PM. Which day suits you?" },
    { name: "Missed you", channel: "sms", language: "English", body: "Northfield Admissions: we tried to reach you about {course}. Reply or call back on the office number." },
    { name: "Documents pending", channel: "sms", language: "English", body: "Northfield Admissions: please send your pending documents to complete your {course} application." },
    { name: "Follow-up", channel: "email", language: "English", body: "Dear {name},\n\nThank you for your interest in {course} at Northfield Business School. Here is what happens next." },
    { name: "Documents pending", channel: "whatsapp", language: "English", body: "Hi {name}, to finish your {course} application we still need a few documents. Send them here or bring them to the office." },
    { name: "Documents pending", channel: "whatsapp", language: "Hindi", body: "Namaste {name}, {course} application ke liye kuch documents baaki hain. Yahan bhej dijiye ya office le aaiye." },
    { name: "Call back", channel: "whatsapp", language: "Hindi", body: "Namaste {name}, maine {course} ke baare mein call kiya tha. Baat karne ka sahi samay kya hai?" },
    { name: "Call back", channel: "whatsapp", language: "Marathi", body: "Namaskar {name}, {course} baddal mi call kela hota. Bolayla kadhi vel aahe?" },
    { name: "Missed you", channel: "sms", language: "Hindi", body: "Northfield Admissions: {course} ke liye humne aapse sampark karne ki koshish ki. Reply kijiye ya office number par call kijiye." },
    { name: "Campus visit", channel: "webchat", language: "English", body: "Campus visits run Monday to Saturday, 10 AM to 4 PM. Which day suits you, {name}?" },
    { name: "Fee structure", channel: "webchat", language: "English", body: "Here is the fee structure for {course}. Ask me anything about it here." },
    { name: "Documents pending", channel: "email", language: "English", body: "Dear {name},\n\nTo complete your {course} application we still need the documents marked pending. You can reply with them or bring them to the office." },
  ];
  await chunk("templates", templates);

  // A few register entries so the desk's "Who opened this record" has history. Only on an empty register.
  const [{ n }] = await sql<{ n: number }[]>`select count(*)::int as n from access_log`;
  if (n === 0) {
    const arjun = staffId("arjun");
    const entries = [
      { actor: arjun, role: "lead", student: aarav.id, at: istAt(1, 12, 3) },
      { actor: priya, role: "counsellor", student: aarav.id, at: istAt(1, 17, 12) },
    ];
    for (const e of entries) {
      await sql`select append_access_log(${e.actor}, ${e.role}, null, 'seed', 'open_record', ${e.student}, 'allowed', ${sql.json({ seeded: true })}, ${e.at})`;
    }
  }

  const counts = await sql<{ t: string; n: number }[]>`
    select 'students' t, count(*)::int n from students union all select 'interactions', count(*)::int from interactions
    union all select 'contact_points', count(*)::int from contact_points union all select 'stage_history', count(*)::int from stage_history
    union all select 'follow_ups', count(*)::int from follow_ups union all select 'waiting', count(*)::int from students where waiting_since is not null`;
  console.log(counts.map((c) => `${c.t}: ${c.n}`).join(", "));
  const byCh = await sql<{ channel: string; n: number }[]>`select channel, count(*)::int n from interactions group by 1 order by 2 desc`;
  console.log("channels:", byCh.map((c) => `${c.channel} ${c.n}`).join(", "));
  // Mark what the seed wrote, so reviewer mode can keep it fresh without touching reviewers' own work.
  for (const t of ["students", "interactions", "follow_ups", "stage_history", "documents"]) await sql`update ${sql(t)} set seeded = true`;
  await sql`insert into demo_clock (id, anchor) values (1, now()) on conflict (id) do update set anchor = now()`;
  // Reviewers can put a persona back to this state from the student phone.
  console.log("persona snapshots:", await snapshotPersonas(sql));
  await sql.end();
}

main().catch(async (e) => { console.error("Seed failed:", e.message); await sql.end(); process.exit(1); });
