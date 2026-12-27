// Turning stored rows into what staff see. Never handles full contacts.

export function previewText(body: string, max = 80): string {
  const t = body.replace(/\[\[sealed:phone\]\]/g, "(number sealed)").replace(/\[\[sealed:email\]\]/g, "(email sealed)").replace(/\s+/g, " ").trim();
  return t.length > max ? t.slice(0, max - 1).trimEnd() + "\u2026" : t;
}

export function firstName(name: string | null | undefined): string {
  return (name ?? "").split(" ")[0] || "Someone";
}

export const ROLE_LABEL: Record<string, string> = { counsellor: "counsellor", lead: "team lead", manager: "manager" };
