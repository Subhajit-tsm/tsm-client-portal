"""Monitor the TSM Meta Ads Managed Agent deployment.

Usage:
    python monitor.py                      # stream the latest run's session, send "Any updates?"
    python monitor.py "Status of Radheshyam?"  # send a custom message instead
    python monitor.py --list               # print the last 10 runs

Requires ANTHROPIC_API_KEY in the environment.

Prepared by Sam
"""

import argparse
import os
import sys

import anthropic

DEPLOYMENT_ID = "depl_01KrEMenWk7UQPycoAuvLm7Z"
DEFAULT_MESSAGE = "Any updates?"
NO_SESSION_MESSAGE = "No runs with a session yet — the first one starts on the schedule."


def get_client() -> anthropic.Anthropic:
    if not os.environ.get("ANTHROPIC_API_KEY"):
        sys.exit("Set ANTHROPIC_API_KEY in your environment before running this script.")
    return anthropic.Anthropic()


def list_runs(client: anthropic.Anthropic, limit: int = 10) -> int:
    runs = client.beta.deployment_runs.list(deployment_id=DEPLOYMENT_ID)
    rows = list(runs.data)[:limit]
    if not rows:
        print("No runs found for this deployment.")
        return 0
    print(f"{'run_id':<40} {'status':<12} {'created_at':<28} session_id")
    for r in rows:
        print(
            f"{str(getattr(r, 'id', '-')):<40} "
            f"{str(getattr(r, 'status', '-')):<12} "
            f"{str(getattr(r, 'created_at', '-')):<28} "
            f"{getattr(r, 'session_id', None) or '-'}"
        )
    return 0


def stream_latest(client: anthropic.Anthropic, message: str) -> int:
    runs = client.beta.deployment_runs.list(deployment_id=DEPLOYMENT_ID)
    run = next((r for r in runs.data if r.session_id), None)
    if run is None:
        print(NO_SESSION_MESSAGE)
        return 0

    session_id = run.session_id
    print(f"Run {run.id} -> session {session_id}", file=sys.stderr)

    with client.beta.sessions.events.stream(session_id=session_id) as stream:
        client.beta.sessions.events.send(
            session_id=session_id,
            events=[
                {
                    "type": "user.message",
                    "content": [{"type": "text", "text": message}],
                }
            ],
        )

        for event in stream:
            etype = str(event.type)
            if etype == "agent.message":
                for block in event.content:
                    if block.type == "text":
                        print(block.text, end="", flush=True)
            elif etype == "agent.tool_use":
                print(f"\n[Using tool: {event.name}]", flush=True)
            elif etype == "session.status_idle":
                print("\n\nAgent finished.", flush=True)
                return 0
            elif etype == "session.error" or "error" in etype:
                detail = getattr(event, "error", None) or getattr(event, "message", None) or etype
                print(f"\nSession error ({etype}): {detail}", file=sys.stderr, flush=True)
                return 1

    print("\nStream closed before the session went idle.", file=sys.stderr)
    return 1


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Monitor the TSM Meta Ads Managed Agent.")
    parser.add_argument("message", nargs="?", default=DEFAULT_MESSAGE,
                        help='Message to send to the session (default: "Any updates?")')
    parser.add_argument("--list", action="store_true", help="Print the last 10 runs and exit.")
    args = parser.parse_args(argv)

    try:
        client = get_client()
        if args.list:
            return list_runs(client)
        return stream_latest(client, args.message)
    except anthropic.AuthenticationError:
        print("Authentication failed. Check that ANTHROPIC_API_KEY is set to a valid key.",
              file=sys.stderr)
        return 1
    except anthropic.APIError as exc:
        print(f"Anthropic API error: {exc}", file=sys.stderr)
        return 1
    except KeyboardInterrupt:
        print("\nInterrupted.", file=sys.stderr)
        return 130


if __name__ == "__main__":
    sys.exit(main())
