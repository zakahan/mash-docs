# 版本说明

| 版本 | 适用范围 |
|---|---|
| `v0.8`（latest） | 支持独享网关下以工作负载 TIP 令牌无 AK 加载沙箱 Skill（`VE_SKILLS_AUTH_MODE`）；新增沙箱数据面端点模式配置；控制面地域支持 `AGENTKIT_TOOL_REGION` 回退读取 `REGION`（火山引擎与 BytePlus 均生效）。 |
| `v0.7` | 新增对话运行控制（`/abort`、`/queue_status`、`/steer`、`/followup`）；支持 `agentVersion: 0` 草稿与 `GetAgent.Payload` 配置覆盖；扩展 `harness.mcp_servers[]` 与 `model_api_key_name`。 |
| `v0.6` | **破坏性变更**：控制面调用从 `GetHarness` 切换为 `GetAgent`（`AgentID` / `AgentVersion`）；Harness App 会话绑定与版本字段全面替换为 `agentId` / `agent_id` 与 `agentVersion` / `agent_version`，不再接受旧 `harnessId` / `harnessVersion` 字段。 |
| `v0.5` | 按会话解析 MCP 服务，支持单轮选择服务、设置推理强度和选择沙箱工具。 |
| `v0.4` | 会话输入文件异步准备；会话沙箱文件上传、列出、下载；ReadFile 图片视觉输入；重启后重新附着仍有效的沙箱。 |
| `v0.3` | Cloud 会话绑定与显式刷新。自定义 Skill 使用空间中加载时可见的最新版本。 |
| `v0.2` | 请求级 Harness 配置与会话技能包。 |

控制面字段 `AgentVersion` 是 Agent 配置资源的修订号。镜像版本由部署选择。参见[创建 Agent 到对话](app/flow.md)。

## v0.8 变更 {#08-changes}

- **独享网关无 AK 加载沙箱 Skill（TIP 模式）**：独享网关（`GatewayMode=Exclusive`）下绑定 `agentId` 时，Runtime 默认通过工作负载 TIP 令牌向沙箱下发 Skill 拉取凭证，无需将临时 AK/SK 传入沙箱（由 `VE_SKILLS_AUTH_MODE` 控制，默认 `auto` 在条件不满足时回退 STS；设为 `tip` 可强制禁止回退）。见[沙箱无 AK 加载 Skill](app/gateway-tip.mdx)与[高级配置与环境变量](app/advanced.md)。
- **控制面地域回退与沙箱端点模式**：`GetAgent`、`GetEnvironment`、`GetMCPService`、`ListSkillsBySpaceId` 等控制面请求依次读取 `AGENTKIT_TOOL_REGION`、`REGION` 与云环境默认地域（火山引擎为 `cn-beijing`，BytePlus 为 `ap-southeast-1`）；新增 `VEADK_AIO_ENDPOINT_MODE`（`auto`/`public`）控制沙箱数据面端点选择。见[高级配置与环境变量](app/advanced.md)。

## v0.7 变更 {#07-changes}

### 对话运行控制

| 变更范围 | 原接口或字段 | 当前接口或字段 | 说明 |
|---|---|---|---|
| 对话控制 | 无 | `POST /abort`、`POST /steer`、`POST /followup` | 分别终止执行、中途调整指令和排队追加消息；控制对象是正在通过 `/run_sse` 执行的会话。 |
| 消息队列查询 | `POST /run-control` · `GetRunControl` | `POST /queue_status` · `GetQueueStatus` | 查询待处理消息和指定命令的处理状态，同时返回执行及清理状态；旧路径已移除，调用返回 404。 |
| 控制请求标识 | `request_id`、`queued_request_id` | `requestId`、`queuedRequestId` | 四个控制接口的顶层请求字段只接受驼峰名称，包括 `appName`、`userId`、`sessionId` 和 `newMessage`；下划线名称及额外字段返回 422。 |
| 控制响应 | `request_id`、`active_run`、`last_run`、`cleanup_state`、`request_result`、`pending_inputs` | `requestId`、`activeRun`、`lastRun`、`cleanupState`、`requestResult`、`pendingInputs` | 运行摘要中的 `llm_calls`、`tool_stop_state` 同步改为 `llmCalls`、`toolStopState`。 |

原 `/run_sse` 请求与 SSE 事件格式、请求头及错误码保持原协议。队列为空只表示没有待处理消息，执行是否结束应读取 `activeRun` 和 `lastRun`。完整请求、响应及使用限制见[对话终止接口](api/abort.md)。

### Agent 草稿与覆盖字段扩展

- **Agent 草稿与 `GetAgent.Payload` 覆盖**：创建绑定会话支持 `agentVersion: 0` 选择已保存草稿；支持通过 `GetAgent.Payload` 覆盖 `model`、`systemPrompt`、`skills`、`mcpServers`、`tools` 与 `webSearch`，非法或不支持的字段按容错规则回退。见[Agent 配置与版本管理](app/snapshots.md)。
- **`/run_sse` 覆盖字段扩展**：`harness.mcp_servers[]` 新增可选字段 `name`、`headers`；`harness` 新增可选字段 `model_api_key_name`。见[对话调用接口](api/chat.md#harness-overrides)。

## 0.6.0 变更（破坏性变更） {#060-changes}

0.6.0 将控制面资源对接与会话绑定字段全面切换至 Agent 语义，不再兼容 0.5 的 `HarnessId` / `harnessId` 与 `HarnessVersion` / `harnessVersion` 字段：

| 变更范围 | 0.5.1 | 0.6.0 | 说明 |
|---|---|---|---|
| 控制面查询接口 | `GetHarness`（`HarnessId`、`HarnessVersion`） | `GetAgent`（`AgentID`、`AgentVersion`） | 会话绑定、刷新和快照恢复统一调用 `GetAgent`，读取 `Result.AgentVersion`。 |
| 运行角色 IAM 权限 | `agentkit:GetHarness` | `agentkit:GetAgent` | 服务身份策略需更新为 `agentkit:GetAgent`。 |
| 控制面管理接口 | `CreateHarness`、`GetHarness`、`ListHarnesses`、`UpdateHarness`、`ArchiveHarness`、`DeleteHarness`、`ListHarnessVersions` | `CreateAgent`、`GetAgent`、`ListAgents`、`UpdateAgent`、`ArchiveAgent`、`DeleteAgent`、`ListAgentVersions` | 见 [Agent 管理接口](api/harness.md)。 |
| 会话绑定与版本请求字段 | `harnessId` / `harness_id`、`harnessVersion` / `harness_version` | `agentId` / `agent_id`、`agentVersion` / `agent_version` | 适用于 REST 会话创建、`/run_sse` 及 A2A `params.metadata`，不再接受旧字段名。 |
| 持久化 `session.state` | `state.harnessId`、`state.harnessVersion` | `state.agentId`、`state.agentVersion` | 绑定、版本与文件声明统一以驼峰字段名保存。 |

- **控制面错误透传 `request_id`**：调用控制面（`GetAgent`、`GetEnvironment`、`GetMCPService`）失败时，REST 错误响应（403/404/429/502）的 `detail` 与 A2A `-32603`（`error.data`）透传经字符白名单校验的控制面 `code` 与 `request_id`（不透传上游原始错误消息或内部日志头），便于按 `request_id` 排查控制面日志。见[会话管理接口](api/app.md)与[对话调用接口](api/chat.md)。
- **默认内置工具范围**：`agent_toolset_20260401` 的 `DefaultConfig.Enabled` 默认仅对六个本地/沙箱工具（`bash`、`edit`、`read`、`write`、`glob`、`grep`）生效；`web_search` 与 `web_fetch` 默认关闭，需在 `Configs` 或 `/run_sse` 的 `harness.tools` 中显式启用。见[内置工具、MCP 与 Skills](app/tools.md)。
- **会话绑定移除 `workspaceId`**：REST 会话创建与 A2A `params.metadata` 仅使用 `agentId`（以及可选 `environmentId`）绑定资源，控制面 `GetAgent`、`GetEnvironment`、`GetMCPService` 按认证账号与资源 ID 查询，不再传递或校验 `WorkspaceId`。见[会话管理接口](api/app.md)与[对话调用接口](api/chat.md)。

## 0.5.1 变更

绑定会话按 MCPServiceId 解析并缓存服务；/run_sse 支持本轮选择服务。 [MCP 使用方式](app/mcp.mdx)

ADK 对话支持推理强度 model_effort，按工具配置启用沙箱 grep、glob 等工具。 [请求字段和示例](api/chat.md#post-runagentsse)

## 0.4.0 变更

- **沙箱图片读取。** `ReadFile` 将 PNG、JPEG、WebP、GIF 图片作为视觉内容返回，最大 5 MiB；扩展名与文件签名必须一致，图片不支持行范围。Harness Chat 和 OBO 的模型请求可消费视觉块，会话事件维持原有工具响应。
- **会话输入文件。** 创建会话支持 `fileIds`，首次沙箱工具调用时异步准备到 `/workspace/uploads/<fileId>/<filename>`；任务被接受不表示下载完成，依赖配套沙箱镜像。[使用方式与限制](app/sandbox.md#session-input-files)
- **字段命名。** 绑定、版本和刷新字段推荐使用驼峰名称，兼容对应下划线名称；正式刷新字段为 `refreshSnapshot`。
- **默认工作目录。** 沙箱默认工作目录调整为 `/workspace`。
- **会话文件 API。** 新增[上传、列出、下载](api/files.md)操作。上传单文件最多 8 MiB，请求体最多 9 MiB；重复文件名返回 409，不覆盖已有文件。下载支持单段 Range。
- **沙箱恢复。** Runtime 重启或切换实例后，按会话稳定标识重新查找仍有效的物理沙箱。沙箱 TTL 到期后旧文件仍会失效。
