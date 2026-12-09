#!/usr/bin/env python3
"""
One-command Coolify deployment script for TradingGoalTracker.

Uses the Coolify REST API (token from COOLIFY_API_TOKEN, .env, or ~/.gemini/coolify_token.txt)
to push local git commits (optional) and trigger + monitor a Coolify deployment.

Examples:
  python deploy_to_coolify.py                  # Push any unpushed commits & deploy trading-goal-tracker
  python deploy_to_coolify.py --commit "fix"   # Commit tracked changes, push, and deploy
  python deploy_to_coolify.py --force          # Force rebuild without Docker cache
  python deploy_to_coolify.py --status         # Check current app & latest deployment status
  python deploy_to_coolify.py --app mt5-bridge # Deploy another Coolify app by name or UUID
"""

import argparse
import json
import os
import subprocess
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from typing import Any, Dict, List, Optional

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
ENV_FILE = os.path.join(BASE_DIR, ".env")

DEFAULT_BASE_URL = "https://coolify.crazyautomation.cloud"
DEFAULT_APP_UUID = "j9efslztadbsh2vlffaob3oy"  # trading-goal-tracker
TERMINAL_STATUSES = {"finished", "failed", "cancelled", "cancelled-by-user"}


def load_env_file(path: str) -> Dict[str, str]:
    values: Dict[str, str] = {}
    if not os.path.exists(path):
        return values
    with open(path, "r", encoding="utf-8") as f:
        for raw_line in f:
            line = raw_line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            key, val = line.split("=", 1)
            val = val.strip().strip('"').strip("'")
            values[key.strip()] = val
    return values


def resolve_token(env_vars: Dict[str, str]) -> str:
    token = os.environ.get("COOLIFY_API_TOKEN") or env_vars.get("COOLIFY_API_TOKEN", "")
    if token:
        return token.strip()

    candidate_paths = [
        os.path.join(os.path.expanduser("~"), ".gemini", "coolify_token.txt"),
        r"C:\Users\Unknown\.gemini\coolify_token.txt",
    ]
    for path in candidate_paths:
        if os.path.exists(path):
            with open(path, "r", encoding="utf-8") as f:
                t = f.read().strip()
                if t:
                    return t
    return ""


class CoolifyClient:
    def __init__(self, base_url: str, token: str) -> None:
        self.base_url = base_url.rstrip("/")
        self.token = token

    def request(self, method: str, path: str, timeout: int = 30, payload: Optional[Dict[str, Any]] = None) -> Any:
        url = f"{self.base_url}{path}"
        data = json.dumps(payload).encode("utf-8") if payload is not None else (b"" if method == "POST" else None)
        req = urllib.request.Request(
            url,
            data=data,
            method=method,
            headers={
                "Authorization": f"Bearer {self.token}",
                "Accept": "application/json",
                "Content-Type": "application/json",
                "User-Agent": "TradingGoalTracker-Deployer/1.0",
            },
        )
        try:
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                body = resp.read().decode("utf-8")
                return json.loads(body) if body else {}
        except urllib.error.HTTPError as e:
            err_body = e.read().decode("utf-8", errors="replace")
            raise RuntimeError(f"Coolify API {method} {path} failed ({e.code}): {err_body[:400]}") from e
        except urllib.error.URLError as e:
            raise RuntimeError(f"Coolify API connection error for {url}: {e.reason}") from e

    def list_applications(self) -> List[Dict[str, Any]]:
        data = self.request("GET", "/api/v1/applications")
        if isinstance(data, list):
            return data
        if isinstance(data, dict) and isinstance(data.get("data"), list):
            return data["data"]
        return []

    def get_application(self, uuid: str) -> Dict[str, Any]:
        return self.request("GET", f"/api/v1/applications/{urllib.parse.quote(uuid)}")

    def get_app_deployments(self, uuid: str, take: int = 1) -> List[Dict[str, Any]]:
        data = self.request("GET", f"/api/v1/deployments/applications/{urllib.parse.quote(uuid)}?take={take}")
        if isinstance(data, dict) and isinstance(data.get("deployments"), list):
            return data["deployments"]
        return []

    def get_deployment(self, deployment_uuid: str) -> Dict[str, Any]:
        return self.request("GET", f"/api/v1/deployments/{urllib.parse.quote(deployment_uuid)}")

    def trigger_deploy(self, uuid: str, force: bool = False) -> Dict[str, Any]:
        query = urllib.parse.urlencode({"uuid": uuid, "force": "true" if force else "false"})
        return self.request("POST", f"/api/v1/deploy?{query}", timeout=60, payload={"uuid": uuid, "force": force})


def run_git(args: List[str], check: bool = True) -> subprocess.CompletedProcess:
    return subprocess.run(
        ["git", "-C", BASE_DIR, *args],
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        check=check,
    )


def sync_git(commit_message: Optional[str], skip_git: bool) -> None:
    if skip_git:
        print("[git] Skipping git checks (--skip-git).")
        return

    branch = run_git(["rev-parse", "--abbrev-ref", "HEAD"]).stdout.strip()
    tracked_dirty = run_git(["diff", "--name-only"]).stdout.strip().splitlines()
    staged_dirty = run_git(["diff", "--cached", "--name-only"]).stdout.strip().splitlines()

    if commit_message:
        if tracked_dirty or staged_dirty:
            print(f"[git] Staging tracked modifications ({len(set(tracked_dirty + staged_dirty))} file(s))...")
            run_git(["add", "-u"])
            run_git(["commit", "-m", commit_message])
            print(f"[git] Committed: {commit_message}")
        else:
            print("[git] No tracked changes to commit.")
    elif tracked_dirty or staged_dirty:
        print("[git] Warning: You have uncommitted tracked changes that will NOT be included in this deploy:")
        for f in sorted(set(tracked_dirty + staged_dirty))[:10]:
            print(f"       - {f}")
        print('      Tip: pass --commit "your message" to commit & push tracked changes automatically.')

    ahead_proc = run_git(["rev-list", "--count", "@{u}..HEAD"], check=False)
    ahead_count = int(ahead_proc.stdout.strip() or "0") if ahead_proc.returncode == 0 else 0

    if ahead_count > 0:
        print(f"[git] Pushing {ahead_count} local commit(s) to origin/{branch}...")
        run_git(["push", "origin", branch])
        print(f"[git] Pushed origin/{branch}.")
    else:
        print(f"[git] origin/{branch} is up to date.")


def resolve_app_uuid(client: CoolifyClient, target: str) -> str:
    if len(target) >= 20 and target.isalnum() and target.islower():
        return target

    apps = client.list_applications()
    for app in apps:
        if app.get("uuid") == target or app.get("name", "").lower() == target.lower():
            return app["uuid"]
    raise RuntimeError(f"Could not find Coolify application matching '{target}'.")


def parse_logs(raw_logs: Any, tail: int = 30) -> List[str]:
    if not raw_logs:
        return []
    entries = raw_logs
    if isinstance(raw_logs, str):
        try:
            entries = json.loads(raw_logs)
        except json.JSONDecodeError:
            return raw_logs.splitlines()[-tail:]

    lines: List[str] = []
    if isinstance(entries, list):
        for entry in entries:
            if isinstance(entry, dict):
                out = str(entry.get("output", "")).rstrip()
                if out:
                    lines.extend(out.splitlines())
            elif isinstance(entry, str):
                lines.append(entry)
    return lines[-tail:]


def print_status(client: CoolifyClient, app_uuid: str) -> None:
    app = client.get_application(app_uuid)
    deployments = client.get_app_deployments(app_uuid, take=1)
    print(f"App:        {app.get('name')} ({app.get('uuid')})")
    print(f"Status:     {app.get('status')}")
    print(f"Domains:    {app.get('fqdn')}")
    print(f"Repo:       {app.get('git_repository')} @ {app.get('git_branch')}")
    if deployments:
        latest = deployments[0]
        commit = (latest.get("commit") or "")[:7]
        print(f"Latest:     {latest.get('deployment_uuid')} | {latest.get('status')} | commit {commit or 'n/a'} | {latest.get('created_at')}")
        if latest.get("deployment_url"):
            print(f"Dashboard:  {client.base_url}{latest['deployment_url']}")


def deploy_and_watch(
    client: CoolifyClient,
    app_uuid: str,
    force: bool,
    wait: bool,
    show_logs: bool,
    timeout_seconds: int,
) -> int:
    app = client.get_application(app_uuid)
    print(f"[coolify] Deploying {app.get('name')} ({app_uuid}) | force={force}")
    resp = client.trigger_deploy(app_uuid, force=force)

    deployments = resp.get("deployments") or []
    if not deployments:
        print(f"[coolify] Unexpected deploy response: {json.dumps(resp)}")
        return 1

    dep_uuid = deployments[0].get("deployment_uuid", "")
    msg = deployments[0].get("message", "Deployment queued.")
    print(f"[coolify] {msg} (deployment: {dep_uuid})")

    if not wait:
        print(f"[coolify] Fire-and-forget mode (--no-wait). Check dashboard: {client.base_url}")
        return 0

    start = time.monotonic()
    last_status = None
    dep_data: Dict[str, Any] = {}

    while True:
        dep_data = client.get_deployment(dep_uuid)
        status = dep_data.get("status", "unknown")
        elapsed = int(time.monotonic() - start)

        if status != last_status:
            print(f"[coolify] [{elapsed:>3}s] Status: {status}")
            last_status = status

        if status in TERMINAL_STATUSES:
            break

        if elapsed >= timeout_seconds:
            print(f"[coolify] Timed out after {timeout_seconds}s (current status: {status}).")
            return 2

        time.sleep(4)

    dep_url = dep_data.get("deployment_url")
    if dep_url:
        print(f"[coolify] Deployment URL: {client.base_url}{dep_url}")

    if show_logs or last_status != "finished":
        log_lines = parse_logs(dep_data.get("logs"), tail=35)
        if log_lines:
            print("\n--- Deployment Log Tail ---")
            for line in log_lines:
                print(line)
            print("---------------------------\n")

    if last_status == "finished":
        commit = (dep_data.get("commit") or "")[:7]
        print(f"[coolify] Deployment finished! Commit: {commit or 'HEAD'}")
        print(f"[coolify] Live URLs: {app.get('fqdn')}")
        return 0

    print(f"[coolify] Deployment ended with status: {last_status}")
    return 1


def main() -> int:
    parser = argparse.ArgumentParser(description="Deploy TradingGoalTracker to Coolify.")
    parser.add_argument("--app", default=os.environ.get("COOLIFY_APP_UUID", DEFAULT_APP_UUID), help="Coolify app name or UUID")
    parser.add_argument("--force", action="store_true", help="Force rebuild without Docker cache")
    parser.add_argument("--commit", metavar="MSG", help="Commit modified tracked files with MSG and push before deploying")
    parser.add_argument("--skip-git", action="store_true", help="Skip git status/push checks")
    parser.add_argument("--no-wait", action="store_true", help="Trigger deployment and exit without polling")
    parser.add_argument("--logs", action="store_true", help="Print deployment log tail even on success")
    parser.add_argument("--status", action="store_true", help="Show current app and latest deployment status only")
    parser.add_argument("--timeout", type=int, default=600, help="Polling timeout in seconds (default: 600)")
    args = parser.parse_args()

    env_vars = load_env_file(ENV_FILE)
    base_url = os.environ.get("COOLIFY_BASE_URL") or env_vars.get("COOLIFY_BASE_URL", DEFAULT_BASE_URL)
    token = resolve_token(env_vars)

    if not token:
        print(
            "Error: Coolify API token not found. Set COOLIFY_API_TOKEN or place it in ~/.gemini/coolify_token.txt",
            file=sys.stderr,
        )
        return 1

    client = CoolifyClient(base_url, token)
    try:
        app_uuid = resolve_app_uuid(client, args.app)
        if args.status:
            print_status(client, app_uuid)
            return 0

        sync_git(commit_message=args.commit, skip_git=args.skip_git)
        return deploy_and_watch(
            client=client,
            app_uuid=app_uuid,
            force=args.force,
            wait=not args.no_wait,
            show_logs=args.logs,
            timeout_seconds=args.timeout,
        )
    except Exception as exc:
        print(f"Error: {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
