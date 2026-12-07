# Agent monitor

A small Python CLI that watches the TSM Meta Ads Managed Agent
(deployment `depl_01KrEMenWk7UQPycoAuvLm7Z`). It is a debugging and status tool,
not part of the client portal. The portal reads Supabase and triggers runs through
the `trigger-sync` Edge Function.

Each scheduled run creates a session. The script finds the newest run that has a
session, opens that session's event stream, sends a `user.message`, and prints the
agent's replies until the session goes idle.

## Setup (PowerShell)

```powershell
cd "D:\Claude Code\tsm-client-portal\monitor"
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
$env:ANTHROPIC_API_KEY = "paste-your-key-here"   # session only; do not save it in this file
```

## Run

```powershell
# Stream the latest run's session, sending "Any updates?"
python monitor.py

# Send a different message
python monitor.py "Which accounts failed on the last run?"

# List the last 10 runs (run id, status, created time, session id)
python monitor.py --list
```

## Exit codes

| Code | Meaning |
|---|---|
| 0 | Session went idle, or no run has a session yet |
| 1 | Missing key, authentication failure, API error, or a session error event |
| 130 | Interrupted with Ctrl+C |

## Notes

- Never commit `ANTHROPIC_API_KEY`. Use the environment variable only.
- The script prints the run and session id to stderr so you can reopen a session later.
- Event types other than the ones listed above are ignored. An event whose type contains
  `error` ends the script with exit code 1.

Prepared by Sam
