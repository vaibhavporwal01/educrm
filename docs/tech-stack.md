# EduCRM tech stack brief

| Part | What we used |
|---|---|
| Languages | TypeScript, SQL |
| App | Next.js 16, React 19, Tailwind CSS 4, zod |
| Database | PostgreSQL on Neon (Singapore), `postgres` driver, plain SQL migrations |
| Hosting | Vercel (Singapore functions), GitHub |
| Security | Web Crypto (ECDSA P-256 device keys), AES-256-GCM, HMAC-SHA256, scrypt, hash-chained access register |
| Tests | Vitest, Playwright |
| Design | IBM Plex Sans, Lucide icons, our own logo and components |

## AI
| Tool | Used for |
|---|---|
| Groq, model `openai/gpt-oss-120b` | Inside the app: conversation summary, next step, draft reply. Runs only when clicked. Names and contacts are removed first, and a person always sends |
| Claude | Planning, screen design, documents, slides |
| Claude Code | Writing and testing code |

## Real and simulated
| Channel | Status |
|---|---|
| Web form, web chat, walk-in | Real |
| WhatsApp, SMS, email, call, video | Simulated on the student phone page. Messages pass through the same signed gateway a real provider would use. The WhatsApp messages follow Meta's webhook format |

No templates or code from other projects were used. Every open source package is listed in the README. All student data is synthetic.
