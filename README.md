# Exciladraw

An open-source, real-time collaborative whiteboard. Draw shapes, arrows and freehand
strokes on an infinite canvas — every stroke syncs live with everyone in the room.

## Your diagrams

`/room` shows every diagram you can open as a live picture, filed in sections
such as one per project. Type a name to start a new one, search with <kbd>/</kbd>,
and use a card's menu to rename it or move it to another section.

**Import** takes `.excalidraw` files, a whole folder of them, or a library file.
Each drawing becomes its own diagram, and a folder of projects becomes one
section per project. To gather everything on a computer into one file first:

```sh
pnpm --filter exciladraw-frontend bundle-diagrams mine.library.json ~/Projects "~/Work=Work" --canvas canvas.json
```

`--canvas` takes a saved Excalidraw canvas that holds many diagrams and splits
it into separate ones. `*.library.json` is ignored by git, because these files
hold your own drawings.

## Working with agents

Claude or any MCP assistant can list, read, draw and edit diagrams. Make a key
under **Account > Agent access**, which also gives the command to run:

```sh
claude mcp add --transport http exciladraw https://exciladraw.pallabdas.me/api/mcp --header "Authorization: Bearer <key>"
```

Diagrams travel as Mermaid flowchart text, so an agent never works out a
coordinate. `edit_diagram` changes one while leaving its layout alone, and open
boards update as it happens. The same operations are plain HTTP under
`/diagrams`, and `window.exciladraw` on an open board. See `/agents` on the site
or [llms.txt](apps/exciladraw-frontend/public/llms.txt).

Agent keys cannot delete diagrams or touch the account. They are signed rather
than stored, and stop working when the password changes.

People have the same tool: **From text** on the diagrams page, and **Diagram
from text** and **Copy as text** in a board's menu.

## Diagram tools

- Hand-drawn or clean lines, Excalifont lettering, hatched fills, dashed strokes
  and five kinds of arrowhead.
- Arrows attach to boxes and follow them. Double-click a box or an arrow to
  label it; labels wrap, stay centred, and make a short box taller.
- Resize, group, layer, align, distribute, and copy a style from one shape to another.
- Copy and paste in both directions with Excalidraw's own format: paste from
  Excalidraw straight onto a board, or export an `.excalidraw` file.
- Export PNG or SVG, dark or light, with or without a background, for the board
  or just the selection.
- A board opens at once from the copy kept in your browser. Edits made while the
  connection is down wait, and are sent when it returns.

Press <kbd>?</kbd> on a board for every shortcut. See
[the diagram workflow guide](docs/diagram-workflow.md) for templates, file limits
and verification details.

## Repository layout

This Turborepo includes the following apps and packages:

### Apps

- `exciladraw-frontend`: the main [Next.js](https://nextjs.org/) app — landing page, auth, rooms and the drawing canvas
- `http-backend`: the Express API for auth, rooms and persisted strokes
- `ws-backend`: the server that is deployed. It broadcasts strokes to everyone in a
  room and answers the HTTP API from `http-backend` on the same port
- `web`: a small Next.js playground app used while prototyping

### Packages

- `@repo/ui`: shared React components
- `@repo/common`: zod schemas for the API, the shape types and the websocket
  protocol, shared by the frontend and both backends
- `@repo/backend-common`: shared backend config (JWT secret)
- `@repo/db`: the Prisma client and schema
- `@repo/eslint-config`: `eslint` configurations
- `@repo/typescript-config`: `tsconfig.json`s used throughout the monorepo

Each package/app is 100% [TypeScript](https://www.typescriptlang.org/).

## How a board works

A board is a room, and a room is private. Membership is the single check every
read and write goes through, on both the HTTP API and the websocket server — a
room you are not a member of answers `404`, the same as one that does not exist.

You get into a room one of two ways: you created it, or you opened its invite
link. Every room carries a random invite code, so a room id on its own is not
enough to reach someone else's board.

```
POST /room              create a board (you become its first member)
POST /room/import       create a board that already holds its shapes
PATCH /room/:id         rename it, or move it to another section
POST /room/join         redeem an invite code
GET  /room              boards you are a member of, each with a fingerprint of its contents
GET  /room/contents     the strokes on several boards at once (?ids=1,2,3)
GET  /room/:id          one board, with its invite code if you own it
DELETE /room/:id        owner deletes it; anyone else leaves it
GET  /chats/:roomId     the strokes on a board, oldest first
```

A board's section is part of its name, as `Section / Title`, so sections need no
schema change and travel with the board when it is shared.

The websocket protocol carries five client messages — `join_room`,
`leave_room`, `draw`, `update` and `erase`, plus `cursor` for presence. Every
frame is validated against the shared zod schema before anything is stored, and
each shape carries an id so it can be moved, restyled, undone or erased without
rewriting the whole board.

## Getting started

Install dependencies:

```sh
pnpm install
```

Set up the environment variables (see below), then run the migrations:

```sh
pnpm --filter @repo/db exec prisma migrate dev
pnpm --filter @repo/db exec prisma generate
```

Run the app in development:

```sh
pnpm dev:app
```

The server reads `DATABASE_URL` and `JWT_SECRET` from `.env.local` at the root
of the repository when it exists.

By default:

- frontend → http://localhost:3000
- API and websocket → http://localhost:8080 and ws://localhost:8080

## Environment variables

`apps/exciladraw-frontend/.env.local`

| Variable                   | Default                 | Description               |
| -------------------------- | ----------------------- | ------------------------- |
| `NEXT_PUBLIC_WS_URL`       | `ws://localhost:8080`   | URL of the server; the HTTP address follows from it |
| `NEXT_PUBLIC_API_URL`      | same server             | Only needed when the API runs somewhere else |

The site passes `/api/*` on to the server, so the browser never has to ask for
cross-origin permission before a request.

`apps/http-backend` / `apps/ws-backend`

| Variable       | Default            | Description                             |
| -------------- | ------------------ | --------------------------------------- |
| `PORT`         | `8080`             | Port to listen on                       |
| `CORS_ORIGIN`  | `*`                | Allowed origin for the HTTP API         |
| `JWT_SECRET`   | —                  | Secret used to sign and verify tokens   |
| `DATABASE_URL` | —                  | Postgres connection string for Prisma   |
| `SITE_URL`     | the live site in production | Used in the links agents are given |

## Build

When deploying an update, apply pending database migrations before starting the
new backends. Building the app or generating Prisma Client does not update the
database schema:

```sh
pnpm db:deploy
pnpm db:generate
pnpm db:status
```

Set `DATABASE_URL` for the target database in the deployment environment (or in
`packages/db/.env` locally). Use `pnpm db:deploy` as the hosting service's
pre-deploy/release command and `pnpm db:generate` before building the backends.
The migration command is safe to run again after migrations have been applied.

If sign-in succeeds but the boards page says **Something went wrong**, check
`pnpm db:status` and the backend logs. The board API requires the
`20260830090000_room_membership_and_shape_ids` migration. It adds invite codes,
memberships for existing board owners, and IDs for existing drawing records;
it preserves accounts and drawings. Apply it with `pnpm db:deploy`, rather than
resetting the database or recreating the account.

```sh
pnpm build
```

Build a single app with a [filter](https://turborepo.dev/docs/crafting-your-repository/running-tasks#using-filters):

```sh
pnpm build --filter=exciladraw-frontend
```

On Render the global npm folder is read-only, so `npm install -g pnpm` fails.
Run pnpm through `npx` instead. Build command:

```sh
npx -y pnpm@9 install --frozen-lockfile --prod=false && npx -y pnpm@9 --filter @repo/db exec prisma generate && npx -y pnpm@9 --filter ws-backend... build
```

Start command: `node apps/ws-backend/dist/index.js`.

## Type checking and linting

```sh
pnpm check-types
pnpm lint
```

## Health checks

The server exposes `GET /health`, which returns `{"status":"ok"}` — handy for uptime
pings on platforms that sleep idle services.

## Changing a password

On **Your boards**, choose **Password** (the key icon on mobile). Enter your
current password and a unique replacement of at least 12 characters, then update
the saved entry in your browser's password manager. The change preserves your
account and boards. It requires the frontend and HTTP backend to be deployed
together; no database migration is needed.

A browser warning saying a password was found in a data breach comes from the
browser's password manager. It does not mean login failed or establish that this
application's database was breached. Replace the flagged password rather than
disabling the warning.

Run password endpoint tests with `pnpm --filter http-backend test`. They use an
isolated in-memory account store and do not connect to the application database.
