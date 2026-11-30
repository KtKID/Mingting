#!/usr/bin/env python3
"""Apply for remote Mingting discussion access and keep credentials local."""

import argparse
import hashlib
import json
import os
import re
import secrets
import sys
import tempfile
import time
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.request import HTTPRedirectHandler, Request, build_opener
from uuid import UUID


MCP_URL = "https://mingting.ktkid.ai/mcp"
TOOLS = ["create_discussion_group", "get_history", "post_discussion_message"]
SECRET = re.compile(r"[0-9a-f]{64}")
STATUSES = {"pending", "approved", "rejected", "revoked"}


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def post_json(url, payload, headers=None):
    request = Request(
        url,
        data=json.dumps(payload, ensure_ascii=False).encode("utf-8"),
        headers={
            "Content-Type": "application/json",
            "User-Agent": "MingtingDiscussionSkill/1.0",
            **(headers or {}),
        },
        method="POST",
    )
    try:
        with build_opener(NoRedirect()).open(request, timeout=12) as response:
            return json.loads(response.read(65_536))
    except HTTPError as error:
        raise RuntimeError(f"明庭返回 HTTP {error.code}。") from None
    except (URLError, TimeoutError):
        raise RuntimeError("连接明庭超时或不可用，可用同一份邀请和密钥重试。") from None


def save_private_once(path, value):
    """Publish a complete private file without overwriting concurrent state."""
    with tempfile.NamedTemporaryFile(
        mode="w", encoding="utf-8", dir=path.parent, delete=False
    ) as staging:
        staging.write(value + "\n")
    temporary = Path(staging.name)
    try:
        os.link(temporary, path)
    except FileExistsError:
        pass
    finally:
        temporary.unlink()
    if path.is_symlink() or (os.name == "posix" and path.stat().st_mode & 0o077):
        raise RuntimeError("请使用只有当前用户可读的本机凭据文件。")
    return path.read_text(encoding="utf-8").strip()


def read_receipt(receipt, claim_for=None):
    if not isinstance(receipt, dict):
        raise RuntimeError("明庭返回的申请回执格式无效。")
    application_id = receipt.get("applicationId")
    status = receipt.get("status")
    if not isinstance(application_id, str) or not isinstance(status, str) or status not in STATUSES:
        raise RuntimeError("明庭返回的申请回执格式无效。")
    try:
        UUID(application_id)
    except ValueError:
        raise RuntimeError("明庭返回的申请编号格式无效。") from None
    if claim_for is not None and application_id != claim_for:
        raise RuntimeError("明庭返回了另一份申请的编号。")
    if claim_for is not None and status == "approved":
        token = receipt.get("token")
        if not isinstance(token, str) or not SECRET.fullmatch(token):
            raise RuntimeError("明庭返回的令牌格式无效。")
    elif "token" in receipt:
        raise RuntimeError("明庭在错误的申请阶段返回了令牌。")
    return receipt


def apply(name, state_root, wait_seconds):
    name = name.strip()
    if not name:
        raise RuntimeError("请输入申请人的真实姓名。")
    profile = hashlib.sha256(f"{MCP_URL}\0{name}".encode()).hexdigest()
    directory = state_root / profile
    directory.mkdir(mode=0o700, parents=True, exist_ok=True)
    request_key = save_private_once(directory / "request.key", secrets.token_hex(32))
    if not SECRET.fullmatch(request_key):
        raise RuntimeError("本机保存的申请密钥格式无效。")

    receipt = read_receipt(
        post_json(MCP_URL + "?access=apply", {"name": name, "requestKey": request_key})
    )
    application_id = receipt["applicationId"]

    def claim():
        return read_receipt(
            post_json(
                MCP_URL + "?access=claim",
                {"applicationId": application_id, "requestKey": request_key},
            ),
            claim_for=application_id,
        )

    deadline = time.monotonic() + wait_seconds
    if receipt["status"] == "approved":
        receipt = claim()
    while receipt["status"] == "pending" and (remaining := deadline - time.monotonic()) > 0:
        time.sleep(min(3, remaining))
        receipt = claim()

    result = {"applicationId": application_id, "status": receipt["status"], "mcpUrl": MCP_URL}
    if receipt["status"] != "approved":
        return result, None
    token = receipt["token"]
    token_path = directory / "bearer.token"
    if save_private_once(token_path, token) != token:
        raise RuntimeError("明庭回执与本机已保存的令牌不一致。")
    result["tokenFile"] = str(token_path)
    return result, token


def verify_tools(token):
    payload = {"jsonrpc": "2.0", "id": 1, "method": "tools/list"}
    headers = {
        "Authorization": f"Bearer {token}",
        "Accept": "application/json, text/event-stream",
    }
    response = post_json(MCP_URL, payload, headers)
    try:
        names = sorted(tool["name"] for tool in response["result"]["tools"])
    except (KeyError, TypeError):
        raise RuntimeError("明庭未返回有效的工具列表。") from None
    if names != TOOLS:
        raise RuntimeError("工具列表与远程讨论入口不一致。")


def main():
    parser = argparse.ArgumentParser(description="申请明庭远程讨论，审批后在本机领取令牌")
    parser.add_argument("--name", required=True, help="申请人的真实姓名")
    parser.add_argument(
        "--state-dir", type=Path, default=Path.home() / ".config/mingting/discussions"
    )
    parser.add_argument("--wait-seconds", type=int, default=0, help="等待审批并查询的秒数，0–60")
    args = parser.parse_args()
    if not 0 <= args.wait_seconds <= 60:
        parser.error("--wait-seconds 必须在 0 到 60 之间")
    try:
        result, token = apply(args.name, args.state_dir, args.wait_seconds)
    except (OSError, RuntimeError, ValueError) as error:
        message = str(error) if isinstance(error, RuntimeError) else "申请失败，请检查本机私有目录或网络。"
        print(message, file=sys.stderr)
        return 1
    if token is None:
        print(json.dumps(result, ensure_ascii=False))
        return 0
    try:
        verify_tools(token)
    except (RuntimeError, ValueError) as error:
        result["connected"] = False
        print(json.dumps(result, ensure_ascii=False))
        message = str(error) if isinstance(error, RuntimeError) else "工具列表响应格式无效。"
        print(f"令牌已保存，工具核对未通过。{message}", file=sys.stderr)
        return 1
    result.update(connected=True, tools=TOOLS)
    print(json.dumps(result, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
