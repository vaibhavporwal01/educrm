import "server-only";
import { z } from "zod";
import { UUID_RE } from "./scope";

export const PIPELINE_STAGES = ["new", "contacted", "counselling", "applied", "enrolled"] as const;
export const LOST_REASONS = ["Fee too high", "Chose another college", "Not eligible", "Location", "No response", "Not interested"] as const;
export const CARD_MAX = 25;

export const ColumnQuery = z.object({
  stage: z.enum(PIPELINE_STAGES),
  owner: z.string().regex(UUID_RE).optional(),
});

export const MoveBody = z.object({
  studentId: z.string().regex(UUID_RE),
  to: z.enum([...PIPELINE_STAGES, "lost"]),
  reason: z.enum(LOST_REASONS).optional(),
  note: z.string().trim().max(200).optional(),
}).refine((b) => b.to !== "lost" || !!b.reason, { message: "lost_needs_reason" });
