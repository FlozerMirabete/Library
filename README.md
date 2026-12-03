# LibraryHub: Library module (SIA 101 Final Project)

Library module of the IDS Colleges college management system. Tracks borrowed books, lost/damaged book issues, penalties and **library clearance**, and confirms students with the **Registrar** module.

**Live site:** Not deployed yet. Add the public URL after deployment.
**Swagger UI:** `<live site>/docs` · **Contract:** `<live site>/openapi.yaml` · **Health:** `<live site>/api/v1/health`

## Main capabilities
- Sign in with a JWT; roles **ADMIN**, **LIBRARIAN**, **SERVICE** (other modules, read-only)
- Record borrowings, mark returned, report lost/damaged (creates an unpaid penalty automatically)
- Penalties: mark paid / unpaid (resolves or re-opens the issue)
- Student clearance, derived from issues and penalties, with manual holds
- Registrar link: student verification, offline handling, status page, student lookup
- Accounts management (ADMIN)
- REST API under `/api/v1` with OpenAPI + Swagger UI, PostgreSQL, Docker, GitHub Actions CI/CD

## Quick start
```bash
cp .env.example .env     # set JWT_SECRET (32+ chars), DB_PASSWORD and the SEED_*_PASSWORD values
docker compose up --build
# open http://localhost:3007   (sign in with the SEED_* usernames/passwords you chose)
```
Without Docker: install Node 22 and PostgreSQL, set `DATABASE_URL`, then `npm install && npm start`.
Tests: `npm run lint && npm run check && npm test` (database tests need `DATABASE_URL` of a throwaway database).

## Stack
Node 22 · Express · PostgreSQL (`pg`) · JWT (`jsonwebtoken`) · bcrypt (`bcryptjs`) · Swagger UI · plain HTML/CSS/JS front end · Docker · GitHub Actions · Render.

## Repository map
| Path | What |
|---|---|
| `server/` | API: `routes/`, `services/` (rules), `repositories/` (SQL), `integrations/registrar.js`, `db/schema.sql`, `openapi.yaml` |
| `public/` | UI + `design-tokens.css` (class design system) |
| `test/` | unit tests, Registrar client tests, API tests on a real database |
| `scripts/` | `lint` and OpenAPI-vs-routes contract check |
| `docs/` | `TEAM-CONTRACT.md`, `integration.md` (agreements log), `architecture.md`, `data-model.md`, `deployment.md`, `design-system.md`, `showcase-guide.md`, `diagrams/` |
| `Dockerfile`, `docker-compose.yml`, `render.yaml`, `.github/workflows/ci-cd.yml` | container, local stack, hosting blueprint, pipeline |

## Configuration
All settings are environment variables; see `.env.example` (no secrets are committed). Registrar integration: `REGISTRAR_MODE=mock|live` and friends, explained in `docs/integration.md`.

## Integration handoff for other modules
See [`docs/INTEGRATION-HANDOFF.md`](docs/INTEGRATION-HANDOFF.md) for the Library base URL placeholder, endpoints, SERVICE-account authentication, copyable request examples, response shapes, offline behavior, and the Registrar outbound connection requirements. Replace placeholders only after deployment and class agreement.

## Contributors
| Member | Assigned role | Responsibility |
|---|---|---|
| Flozer M. Mirabete | Backend | Backend development |
| Jb Pajarillo | Frontend | Frontend development |
| John Paul P. Arisga | Documentation | Project documentation |
