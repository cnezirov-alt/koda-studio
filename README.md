# Koda Studio: desktop AI workspace with a coding agent

A Windows desktop app (Electron, React, TypeScript) for chatting and coding with open and free language models. Personal project by Cahandar Nazirov. [Azerbaijani documentation](README.az.md).

## The coding agent

The model works in one folder that the user picks. It can list, read and write files and run terminal commands, but the user stays in control:

| Rule | Where |
|---|---|
| Paths outside the chosen folder are blocked, including `../` and symbolic links | `src/main/security/sandbox.ts` |
| Deleting files, writing more than ten files at once and every terminal command need the user's approval (automatic approval exists and is off by default) | `src/main/security/fileOps.ts`, `shell.ts` |
| A backup and a log entry are made before a change, so it can be undone | `src/main/security/opLog.ts` |
| Python and JavaScript files written by the agent are checked for syntax errors and empty functions | `src/main/providers/agent.ts` |

## Models

Models are not hard-coded. The app reads each provider's live model list, chooses by the preferences in `config/default-config.json` and moves to the next model when one fails. API keys are entered in the app and encrypted by Windows; none are stored in this repository.

## Run

```bash
npm install
npm run dev
npm run build && npm run test:e2e
```

Requires Node.js 20 or newer and Windows 10 or 11. Known limits are listed in [CHANGELOG.md](CHANGELOG.md) (Azerbaijani).

Built with the help of AI coding tools.
