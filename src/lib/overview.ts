import "server-only";
import { z } from "zod";
import { UUID_RE } from "./scope";

export const PERIODS = { "14": 14, "30": 30, "90": 90 } as const;
export const OverviewQuery = z.object({ period: z.enum(["14", "30", "90"]).default("14") });
export const DeviceBody = z.object({ deviceId: z.string().regex(UUID_RE), action: z.enum(["approve", "revoke"]) });
export const NetworkBody = z.object({ networkId: z.string().regex(UUID_RE), active: z.literal(false) });
