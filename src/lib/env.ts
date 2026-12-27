import "server-only";

function need(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`Missing environment variable ${name}. See .env.example.`);
  return v;
}

function key32(name: string): Buffer {
  const b = Buffer.from(need(name), "base64");
  if (b.length !== 32) throw new Error(`${name} must be 32 bytes, base64 encoded.`);
  return b;
}

export const env = {
  databaseUrl: () => need("DATABASE_URL"),
  contactEncKey: () => key32("CONTACT_ENC_KEY"),
  contactHashKey: () => key32("CONTACT_HASH_KEY"),
  sessionSecret: () => need("SESSION_SECRET"),
  gatewaySecret: () => need("GATEWAY_APP_SECRET"),
  reviewerMode: () => process.env.REVIEWER_MODE === "true",
  reviewerCode: () => process.env.REVIEWER_CODE ?? "",
  groqKey: () => process.env.GROQ_API_KEY ?? "",
  onVercel: () => !!process.env.VERCEL,
};
