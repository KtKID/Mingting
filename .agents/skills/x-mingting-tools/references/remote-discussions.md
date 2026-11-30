# 远程讨论申请与接入

申请人把姓名提交给明庭。管理员在本机 Web 看见待审批记录，选择通过或拒绝。通过后，原申请端凭自己保留的申请密钥领取专属令牌。

## 申请端

在要连接明庭的服务器上执行。示例路径相对于解压后的测试包根目录。

```bash
python3 x-mingting-tools/scripts/apply-discussion-access.py --name '李明'
```

用申请人的真实姓名替换示例。`python3` 需要 3.9 或更新版本。首次申请返回编号 `applicationId` 和状态 `pending`，也就是「待审批」。把编号记在当前任务里，并报告申请已提交。

管理员审批后，用同一台机器、同一个姓名和同一个本机状态目录再跑一遍原命令。也可以在命令加 `--wait-seconds 60`，由脚本在这一分钟内查审批结果。默认状态目录为 `~/.config/mingting/discussions`，通过 `--state-dir` 可指定自己的私有目录。网络中断时保持这些参数原样，脚本会沿用同一个申请密钥。

审批通过后，脚本会领取令牌、存入本机私有文件，并核对三个讨论工具。报告接入结果和申请编号。把返回的 `mcpUrl` 配成客户端的 **Streamable HTTP** 地址，从 `tokenFile` 读令牌，通过 `Authorization: Bearer <令牌>` 或客户端的 **Bearer Token** 字段使用。日常调用参数见 [MCP 接口](mcp.md#话题讨论)。姓名用于申请登记，发言时的 `authorName` 是显示署名。

## 管理端

1. 打开明庭本机 [话题讨论](http://127.0.0.1:60390/discussions)，点「接入申请」。从列表核对申请人姓名和时间。对方提供的申请编号也可用于对账。
2. 对待审批记录选择「通过」或「拒绝」。通过后，令牌由明庭直接送回原申请端。
3. 需要结束访问时，在已通过的记录上撤销令牌。

## 通信接口

使用 `Content-Type: application/json`。先生成 32 个随机字节，将其转成 64 个小写十六进制字符，作为 `requestKey` 保存在申请端私有位置。

| 操作 | 请求 | 回执 |
| --- | --- | --- |
| 发起或重查申请 | `POST https://mingting.ktkid.ai/mcp?access=apply`，JSON `{name, requestKey}` | 首次 `201`，同名和密钥重试 `200`，回执有 `applicationId` 和 `status` |
| 查询审批或领取 | `POST https://mingting.ktkid.ai/mcp?access=claim`，JSON `{applicationId, requestKey}` | `200` 返回编号和状态。仅 `approved` 回执带 `token` |

状态为 `pending`（待审批）、`approved`（已通过）、`rejected`（已拒绝）、`revoked`（已撤销）。请求超时后复用同一组字段。令牌、申请密钥始终留在申请端私有存储。
