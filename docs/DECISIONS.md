# Decisions

Short notes on choices made while building, so reviewers and the team can see why.

## Prompt 1: foundation

- **Device binding.** Login creates a session with no device. The browser then proves it holds its private key (`/api/auth/device/bind`, signed with the stored key) or registers a new key (`/api/auth/device/register`, signed with the new key so the server knows the browser really holds it). Only then does the session get a `device_id`.
- **Pending devices.** With `REVIEWER_MODE=false`, a new browser is saved as `pending` and every office call answers `device_pending` until a manager approves it. The approve screen comes with `/overview` (Prompt 3). Spec lists only `active|revoked`; `pending` was added for this.
- **Extra gate codes.** Besides the spec codes, the gate can answer `not_signed_in`, `session_locked`, `device_revoked`, `device_pending`, `stale_request` (timestamp outside 120 s), `not_found` and `bad_request`. Every refusal writes a register entry and returns its id.
- **Client IP.** On Vercel the gate reads `x-vercel-forwarded-for` (set by the platform), falling back to `x-real-ip`. Off Vercel (local `next start`) it reads `x-forwarded-for`, which the Next server fills from the socket. A self-hosted deployment behind another proxy would need that proxy to overwrite the header.
- **Local network.** The seed adds `127.0.0.1/32` and `::1/128` as "Local development" so the app opens on a developer machine. These never match a real visitor's IP on Vercel.
- **Students have `team_id`.** Needed so a lead sees unassigned students of their team. Not in the spec's column list.
- **Interaction channel `form`.** The web enquiry form is stored as channel `form` (shown as "Web form"), alongside the 7 channels and `note`.
- **Seed randomness.** `design/sample-data.py` is ported to TypeScript with a fixed-seed PRNG (mulberry32). Python's Mersenne Twister isn't reproduced, so counts differ slightly from the Python output, but the patterns (source lift, reply-speed effect, stage drop-off, hours, lost reasons) are the same.
- **Repeatable seed.** Student, user and team ids are derived from fixed names, so re-running the seed keeps register entries pointing at the same students. The seed never touches `access_log`, devices, networks or sessions. It writes two historic register entries (Aarav's opens from yesterday) only when the register is empty.
- **Who can open a desk.** Any active device can be used by any staff member (shared office desks). The device is still tied to the session and checked on every call.
- **Nav.** Only finished screens appear in the nav. Pipeline, follow-ups, walk-in, team, overview, analytics, register and break-in test switch on as they are built.
- **Sending and calls on the desk.** The composer, Call and Video are shown but disabled in this step, with a note. The outbound contact block already runs in the composer. The gateway arrives in Prompt 2.
- **Proxy header bug found in the walkthrough.** The CSP proxy first set an `x-nonce` request header for the CSP nonce, which overwrote the signed request's `x-nonce` and broke every signature. The proxy no longer touches that header; `tests/proxy.test.ts` guards it.
