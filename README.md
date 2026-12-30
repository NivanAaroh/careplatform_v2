# Care Platform

Patient care management MVP: admin, doctor, care team and patient workspaces on one API, database and permission system, plus an AI agent builder.

Stack: Node 22.18+ (TypeScript, no framework), PostgreSQL, React + Vite. Runtime dependencies: `pg`, `react`, `react-dom`.

## Run

```sh
npm install
cp .env.example .env      # set DATABASE_URL, SUPERADMIN_EMAIL, SUPERADMIN_PASSWORD
npm run setup             # schema, clinic, default care services, first Super Admin
npm run build && npm start   # http://localhost:3000
```

Development: `npm run dev` (API) and `npm run web` (UI with reload) in two terminals.

## Live AI

Set `ANTHROPIC_API_KEY` (or `OPENAI_API_KEY` and `OPENAI_MODELS`) on the server and restart. Without a key, agents can be drafted and published after an explicit "untested" confirmation, but testing and chat are disabled. No reply is ever simulated.

## Checks

```sh
npm run typecheck
npm test    # needs an empty, disposable database (TEST_DATABASE_URL); it is wiped on each run
```

## Layout

- `server/access.ts` who can see which patient; `server/auth.ts` sessions and permissions
- `server/llm.ts` provider abstraction; `server/routes/agents.ts` the single agent engine
- `server/schema.sql` database; `server/routes/` API; `web/src/` UI; `shared/permissions.ts` roles

## Rules worth knowing

- A role's permissions apply only to patients related through that role (own patients, care team membership, or the whole clinic for admins).
- Admins cannot read clinical notes or records by default.
- Editing an agent returns it to Draft. Published agents must be paused first.
- Payments are manual records; no gateway is connected.

## Not ready for real patient data

No regulatory or security review has been done. Before real use: HTTPS with `NODE_ENV=production`, MFA, encryption at rest and backups, a retention policy, forced change of temporary passwords, tamper-resistant audit logs, and a data processing agreement with the AI provider. Account administrators can reset any non-admin password (patients included), so treat them as trusted. The AI safety rules are prompt instructions, not a guarantee; review conversations.

Other limits: one clinic per setup, no database migration tool (schema is create-if-missing), double-booking is blocked only for identical start times, and lists are not paginated.
