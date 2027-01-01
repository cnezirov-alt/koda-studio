# Koda Studio: desktop AI workspace with a coding agent

A Windows desktop app (Electron, React, TypeScript) for chatting and coding with open and free language models. Personal project by Cahandar Nazirov. [Azerbaijani documentation](README.az.md).

## The coding agent

The agent has four tools: list files, read a file, write a file and run a terminal command.

| Rule | Where |
|---|---|
| File tools work only inside the folder the user picks; `../`, absolute paths and symbolic links that lead outside are blocked | `src/main/security/sandbox.ts` |
| Every terminal command needs the user's approval (automatic approval exists and is off by default) | `src/main/security/shell.ts` |
| A file is backed up and logged before it is overwritten | `src/main/security/opLog.ts` |
| Python and JavaScript files written by the agent are checked for syntax errors and empty functions | `src/main/providers/agent.ts` |

Known limits: single file writes do not ask for approval, and an approved terminal command can reach files outside the folder.

## Models

Models are not hard-coded. The app reads each provider's live model list, chooses by the preferences in `config/default-config.json` and moves to the next model when one fails. API keys are entered in the app and encrypted by Windows; none are stored in this repository.

## Run

```bash
npm install
npm run dev
npm run build && npm run test:e2e
```

Requires Node.js 20 or newer and Windows 10 or 11. Known limits are listed in [CHANGELOG.md](CHANGELOG.md) (Azerbaijani).

Written in July 2026 and published here in December 2026, so the commit history starts with the finished version. The work log of each development round is in the changelog.

How this was built: I designed the system, made the technical decisions and tested the results. Most of the code was written with AI coding tools under my direction.
