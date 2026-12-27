// The six demo personas used by the student phone simulator. Synthetic numbers that can never be dialled (+91 00000 xxxxx).
// The simulator acts as each persona's own phone, so it knows its own number. The seed uses the same values.
export const PERSONAS = [
  { key: "aarav", name: "Aarav Sethi", note: "MBA Finance, writes in Hinglish", phone: "0000052210", email: "aarav.sethi@example.com" },
  { key: "meera", name: "Meera Kulkarni", note: "BBA, applied", phone: "0000037645", email: "meera.k@example.com" },
  { key: "rohan", name: "Rohan Das", note: "B.Tech CSE, contacted", phone: "0000071018", email: null },
  { key: "isha", name: "Isha Pillai", note: "MBA Finance, new today", phone: "0000044392", email: "isha.pillai@example.com" },
  { key: "kabir", name: "Kabir Anand", note: "BCA, missed call", phone: "0000058771", email: null },
  { key: "sana", name: "Sana Qureshi", note: "MBA Marketing, applied", phone: "0000029504", email: "sana.q@example.com" },
] as const;
export type PersonaKey = (typeof PERSONAS)[number]["key"];
