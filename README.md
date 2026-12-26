# Code Surface

A **surface** is one full-screen page shaped to a single job, on which the user works with one [code-conductor](https://github.com/UnmanagedCode/code-conductor) ("cc") conductor session instead of in its chat. The conductor chooses what to show and in what form; the user answers, comments and approves on the page. What proves useful is saved, with the user's consent, to a library for the next job.

It is a cc plugin: a page (React), a backend (Node), tools for conductor sessions, and a convention with a skill that tells a conductor how to use them.

- [docs/features.md](docs/features.md): what the user sees and can do.
- [docs/protocol.md](docs/protocol.md): routes, messages, refusal codes and formats.
- [docs/architecture.md](docs/architecture.md): how it works, the rules it keeps, storage, tests, accepted gaps.
- [conventions/use-a-surface.md](conventions/use-a-surface.md): what a conductor reads, with examples of a plan block, a component and a library from the web.

## Quick start

1. [Install](#install) the plugin in cc.
2. Say "use a surface for this" in any conductor session. The conductor picks a template that fits, puts the first items up and gives you a link. **Surface** in cc's Apps menu lists all surfaces.
3. Pick, fill in and comment on the page, then **Send**: all of it goes to the conductor as one message of yours. **Approve** or **Send back** decides a plan at once, and takes along what you have not sent.

## Install

Needs Node as in `engines` of [package.json](package.json), and network access for the packages.

1. Add this directory to cc as a project and run `npm install` in it. That also builds the page.
2. In cc, **Settings → Plugins**: enable **Code Surface**. This also switches on the convention "Use a surface" for conductors.
3. Switch on **Auto-start** there if reminders should work without opening a surface first after cc restarts.

- A conductor session reads its tools, convention and skill when it is launched or resumed. One that is already running can call the tools from `run_code` meanwhile.
- After updating: `npm install`, then restart the plugin in Settings → Plugins. Open pages reload themselves once no text field has the focus.

## Key defaults

- A surface is empty until the conductor puts something on it: also the bar to write in and the strip at the top.
- Nothing you enter is sent before you press **Send** or decide a plan, unless a component of the agent says that a press sends at once.
- Nothing enters the library unless you press **Save**.
- A conductor that ends a turn without updating the surface is reminded once.
- A component from an agent is not sandboxed: it runs in the page with cc's origin.

## Known limitations

- The page is tested in Chromium only.
- Only a top-level conductor on cc's own machine can use a surface. A worker cannot, nor can a conductor on another System.
- What you entered and have not sent lives in one browser, as does what counts as changed.
- Smaller gaps: [docs/architecture.md](docs/architecture.md#accepted-gaps).

## Test

| Command | Covers |
|---|---|
| `npm test` | Types, the workshop, the server against a stub cc, and the page in Chromium. Needs `npx playwright install chromium` once |
| `npm run test:server`, `test:workshop`, `test:page`, `typecheck` | One of these; they can run side by side |
| `npm run e2e -- <cc checkout> [screenshot directory]` | The plugin inside a real cc with its fake CLI |
| `npm run try -- <cc checkout> [screenshot directory]` | Boots such a cc with filled surfaces to look at, until Ctrl+C; with a directory it takes pictures and ends |

Tests use the built page and components: run `npm run build` after changing `frontend/`. How the tests work, and how to look at a change of the page: [docs/architecture.md](docs/architecture.md#tests).
