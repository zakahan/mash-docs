---
toc_max_heading_level: 2
---
# 对话终止接口

本页记录 **开发中** 的 Harness App 运行控制接口，尚未纳入本站的 0.6.0 版本快照。接口用于控制正在通过 `/run_sse` 执行的对话，包括终止执行、查询消息队列状态、中途调整指令和排队追加消息。路径相对于已授权的 Runtime 地址；示例使用应用 `harness_agent`、用户 `reader-1`、会话 `report-1`。

先通过[会话管理接口](app.md#post-createsession)创建会话，再通过[流式运行对话](chat.md#post-runagentsse)开始执行。控制请求在 JSON 请求体中提供与 `/run_sse` 相同的 `appName`、`userId` 和 `sessionId`。身份认证部署要求 `userId` 与已验证的调用方一致，不一致返回 403；其他部署沿用 Runtime 的认证方式。若 Runtime 返回 `X-Session-Id`，后续请求原样回传，以便控制请求到达执行所在实例。

控制能力适用于 ADK 后端中使用 LiteLlm 或 ArkLlm 的 Agent，可通过 `/run-control` 的 `capabilities` 核对。运行记录、控制命令去重结果和待处理消息保存在当前实例内存中；实例重启后不恢复这些控制记录。终止后已保存的会话历史能否恢复，取决于会话后端。

## POST /abort {#post-abort}

终止对话执行 · `AbortRun`

终止目标会话的活动执行，停止模型生成和后续任务派发，请求取消已启动的工具及当前执行中的子 Agent，并取消尚未应用的追加消息。接口不删除 Session；必要的历史修复完成并释放会话后，可以在同一 Session 中发送新的用户消息。

首次受理返回 HTTP 202，不等待全部资源清理完成。同一活动执行尚未释放时，使用相同 `request_id` 重试返回 HTTP 200 和原受理结果；执行已经释放后再次调用返回 409、`no_active_run`。受理响应中的 `status: accepted` 表示停止请求已受理，执行终态和清理状态通过 `/run-control` 查询。

### 请求参数

| 字段 | 类型 | 位置 | 必填 | 说明 |
|-|-|-|-|-|
| `Authorization` | string | Header | 是 | 按 Runtime 认证模式提供；Bearer 部署使用 `Bearer <token>`。 |
| `Content-Type` | string | Header | 是 | `application/json`。 |
| `X-Session-Id` | string | Header | 否 | Runtime 返回过该值时原样回传。 |
| `appName` | string | Body | 是 | 与活动 `/run_sse` 请求相同的应用名；兼容 `app_name`，须为非空字符串。 |
| `userId` | string | Body | 是 | 与活动执行相同的用户标识；兼容 `user_id`。身份认证部署要求与已验证的调用方一致。 |
| `sessionId` | string | Body | 是 | 与活动执行相同的会话 ID；兼容 `session_id`，须为非空字符串。 |
| `request_id` | string | Body | 是 | 本次终止命令的去重标识，长度为 1–255 个字符。重试沿用原值；与本次执行的其他控制命令使用不同的值。 |

### 调用示例

```http
POST /abort
Authorization: Bearer <token>
Content-Type: application/json

{
  "appName": "harness_agent",
  "userId": "reader-1",
  "sessionId": "report-1",
  "request_id": "abort-1"
}
```

### 响应字段

| 字段 | 类型 | 位置 | 必返 | 说明 |
|-|-|-|-|-|
| `request_id` | string | Body | 是 | 本次终止命令的去重标识。 |
| `action` | string | Body | 是 | 固定为 `abort`。 |
| `status` | string | Body | 是 | 固定为 `accepted`；执行和资源清理可能仍在进行。 |

### 响应示例

```json
{
  "request_id": "abort-1",
  "action": "abort",
  "status": "accepted"
}
```

已提交的工具结果保留。完整工具调用没有已提交结果时，服务为原调用 ID 保存 `{"result":"<interrupt>","status":"interrupted"}` 形式的 `functionResponse.response`；迟到的工具输出和状态增量不能覆盖中断记录。已停止的 invocation 不能通过原 `invocationId` 或旧工具结果续接，否则 `/run_sse` 返回 409、`stopped_invocation`。

`state: aborted` 可以与 `cleanup_state: pending` 同时出现：本次执行已结束并释放会话，后台工具或连接仍在清理。远端取消按工具协议尽力执行，`tool_stop_state: unknown` 表示不能确认远端工作已经停止；终止不会撤销已经发生的外部写入。

### 错误响应

| HTTP 状态 | `detail` 或触发条件 | 处理方式 |
|---|---|---|
| 401 | Runtime 认证失败。 | 核对调用凭证。 |
| 403 | `user_mismatch`，请求用户与已验证身份不一致。 | 使用当前身份对应的 `userId`。 |
| 409 | `no_active_run`，当前实例没有目标会话的活动执行。 | 查询运行状态，核对会话标识和路由亲和头。 |
| 409 | `unsupported`，当前 Agent 不支持运行控制。 | 查询 `capabilities` 并核对 Agent 后端和模型。 |
| 409 | `request_id_conflict`，该标识已用于其他控制命令。 | 为新的终止命令使用不同标识。 |
| 422 | 字段缺失、类型错误、标识为空、`request_id` 超长，或携带额外字段。 | 按参数表构造请求；不传 `newMessage` 或 `streaming`。 |

## POST /run-control {#post-runcontrol}

查询消息队列状态 · `GetRunControl`

查询目标会话在当前实例中的待处理消息队列。`pending_inputs` 列出尚未应用到模型的 Steer 和 Followup；提供 `request_id` 时，`request_result` 返回指定控制命令的处理状态，可用于确认消息仍在排队、已取出、已应用、被取消或失败。接口同时返回活动执行、最近结束的执行和清理状态，便于判断队列的消费情况。

这里的队列属于单个会话，由 `/steer` 和 `/followup` 提交的消息组成。成功返回 HTTP 200，响应头包含 `Cache-Control: no-store`。接口只从 JSON 请求体定位会话，不读取查询参数；不提供 GET 查询入口。

当前实例没有该会话的运行记录时，仍返回 HTTP 200：`capabilities` 中各项为 `false`，运行记录、清理状态和命令结果为 `null`，`pending_inputs` 为空数组。这不能单独证明其他实例上没有活动执行。

### 请求参数

| 字段 | 类型 | 位置 | 必填 | 说明 |
|-|-|-|-|-|
| `Authorization` | string | Header | 是 | 按 Runtime 认证模式提供；Bearer 部署使用 `Bearer <token>`。 |
| `Content-Type` | string | Header | 是 | `application/json`。 |
| `X-Session-Id` | string | Header | 否 | Runtime 返回过该值时原样回传。 |
| `appName` | string | Body | 是 | 目标应用名；兼容 `app_name`，须为非空字符串。 |
| `userId` | string | Body | 是 | 目标用户标识；兼容 `user_id`。身份认证部署要求与已验证的调用方一致。 |
| `sessionId` | string | Body | 是 | 目标会话 ID；兼容 `session_id`，须为非空字符串。 |
| `request_id` | string or null | Body | 否 | 查询一条已提交消息或控制命令的处理状态，非空值长度为 1–255 个字符；省略或为 `null` 时仍返回队列，`request_result` 为 `null`。 |

### 调用示例

```http
POST /run-control
Authorization: Bearer <token>
Content-Type: application/json

{
  "appName": "harness_agent",
  "userId": "reader-1",
  "sessionId": "report-1",
  "request_id": "followup-1"
}
```

### 响应字段

| 字段 | 类型 | 位置 | 必返 | 说明 |
|-|-|-|-|-|
| `capabilities` | object | Body | 是 | 当前活动记录或最近结束记录所对应的运行控制能力。 |
| `capabilities.steer` | boolean | Body | 是 | 是否支持中途调整指令。 |
| `capabilities.followup` | boolean | Body | 是 | 是否支持排队追加消息。 |
| `capabilities.abort` | boolean | Body | 是 | 是否支持终止执行；为 `true` 不代表当前仍有活动执行。 |
| `active_run` | object or null | Body | 是 | 当前活动执行；不存在时为 `null`。 |
| `active_run.state` | string | Body | 对象存在时必返 | `running`、`waiting` 或 `aborting`；必要收尾失败时也可能为 `failed` 并继续占用会话。 |
| `active_run.cleanup_state` | string | Body | 对象存在时必返 | `pending`、`confirmed` 或 `failed`，表示清理进行中、已完成或失败。 |
| `active_run.llm_calls` | integer | Body | 对象存在时必返 | 本次执行累计的模型调用次数。 |
| `active_run.tool_stop_state` | string | Body | 对象存在时必返 | `not_required` 或 `unknown`；后者表示不能确认工具已停止。 |
| `last_run` | object or null | Body | 是 | 最近结束的执行；尚无结束记录时为 `null`。 |
| `last_run.state` | string | Body | 对象存在时必返 | 最近结束的执行状态，可为 `completed`、`aborted`、`failed` 或 `cancelled`。 |
| `last_run.cleanup_state` | string | Body | 对象存在时必返 | `pending`、`confirmed` 或 `failed`。 |
| `last_run.llm_calls` | integer | Body | 对象存在时必返 | 最近结束的执行累计的模型调用次数。 |
| `last_run.tool_stop_state` | string | Body | 对象存在时必返 | `not_required` 或 `unknown`。 |
| `cleanup_state` | string or null | Body | 是 | 优先取活动执行的清理状态，没有活动执行时取最近结束记录；无记录时为 `null`。 |
| `request_result` | object or null | Body | 是 | 按 `request_id` 查得的消息或控制命令处理结果，优先查活动执行，再查最近结束记录；未指定或未找到时为 `null`。 |
| `request_result.request_id` | string | Body | 对象存在时必返 | 控制命令的去重标识。 |
| `request_result.action` | string | Body | 对象存在时必返 | `abort`、`steer` 或 `followup`。 |
| `request_result.status` | string | Body | 对象存在时必返 | Abort 结果为 `accepted`；追加消息可为 `accepted`、`prepared`、`applied`、`cancelled` 或 `failed`。 |
| `request_result.reason` | string | Body | 否 | 命令被取消或失败时的原因，例如 `abort` 或 `steered`；没有原因时省略。 |
| `pending_inputs` | object[] | Body | 是 | 当前会话尚未应用到模型的 Steer 和 Followup 消息队列，可能为空；有活动执行时只列活动执行的消息，已应用、取消或失败的消息不再列入。 |
| `pending_inputs[].request_id` | string | Body | 是 | 待处理消息的去重标识。 |
| `pending_inputs[].status` | string | Body | 是 | `accepted` 表示已入队，`prepared` 表示已取出但尚未应用到模型。 |

### 响应示例

```json
{
  "capabilities": {"steer": true, "followup": true, "abort": true},
  "active_run": {
    "state": "running",
    "cleanup_state": "pending",
    "llm_calls": 1,
    "tool_stop_state": "not_required"
  },
  "last_run": null,
  "cleanup_state": "pending",
  "request_result": {
    "request_id": "followup-1",
    "action": "followup",
    "status": "accepted"
  },
  "pending_inputs": [
    {"request_id": "followup-1", "status": "accepted"}
  ]
}
```

示例表示当前执行仍在进行，`followup-1` 已受理并在队列中等待。消息取出后状态为 `prepared`，应用到模型后变为 `applied` 并从 `pending_inputs` 移除；此时可继续用同一 `request_id` 查询其处理结果。`pending_inputs: []` 只表示没有待处理消息，执行是否结束仍需读取 `active_run` 和 `last_run`。

查询 Abort 命令时，`request_result.status` 保留受理结果 `accepted`，终止是否完成应读取执行与清理状态。必要的历史修复失败时，活动记录不会被释放，`cleanup_state` 为 `failed`；此时应先排查会话存储和清理错误。

### 错误响应

| HTTP 状态 | `detail` 或触发条件 | 处理方式 |
|---|---|---|
| 401 | Runtime 认证失败。 | 核对调用凭证。 |
| 403 | `user_mismatch`。 | 使用当前身份对应的 `userId`。 |
| 405 | 使用 `GET /run-control`。 | 改用 POST，并在 JSON 请求体中提供会话标识。 |
| 422 | 字段缺失、类型错误、标识为空、`request_id` 非法，或携带额外字段。 | 按参数表构造请求；不传 `newMessage` 或 `streaming`。 |

## POST /steer {#post-steer}

中途调整对话指令 · `SteerRun`

在活动执行中追加新指令，停止当前 Runner invocation 的模型、工具和子 Agent，完成必要的历史修复后，在同一 Session 和原 `/run_sse` 连接中继续执行。不可取消的后台工具可以继续清理，其迟到结果不能写入后续执行。

新指令使用 `newMessage` 提交；也可以通过 `queued_request_id` 提前应用一条尚未消费的 Followup，二者必须且只能提供一个。Steer 受理前已经排队的 Followup 按顺序进入下一次主模型调用，随后是本次指令；受理后新加入的 Followup 继续排队。重试同一 Steer 不会扩大消费范围。

### 请求参数

| 字段 | 类型 | 位置 | 必填 | 说明 |
|-|-|-|-|-|
| `Authorization` | string | Header | 是 | 按 Runtime 认证模式提供；Bearer 部署使用 `Bearer <token>`。 |
| `Content-Type` | string | Header | 是 | `application/json`。 |
| `X-Session-Id` | string | Header | 否 | Runtime 返回过该值时原样回传。 |
| `appName` | string | Body | 是 | 与活动执行相同的应用名；兼容 `app_name`，须为非空字符串。 |
| `userId` | string | Body | 是 | 与活动执行相同的用户标识；兼容 `user_id`。身份认证部署要求与已验证的调用方一致。 |
| `sessionId` | string | Body | 是 | 与活动执行相同的会话 ID；兼容 `session_id`，须为非空字符串。 |
| `request_id` | string | Body | 是 | 本次控制命令的去重标识，长度为 1–255 个字符。 |
| `newMessage` | Content | Body | 条件必填 | 新指令，兼容 `new_message`；与 `queued_request_id` 二选一，不接受 `null`。使用与 `/run_sse` 相同的 ADK Content 结构。 |
| `newMessage.role` | string or null | Body | 否 | 通常为 `user`；省略或为空时按 `user` 处理。 |
| `newMessage.parts` | Part[] | Body | 是 | 非空消息分片数组，支持文本和多模态内容；完整字段见[对话调用接口](chat.md#post-runagentsse)。 |
| `newMessage.parts[].text` | string or null | Body | 否 | 文本指令；仅发送媒体分片也可以。 |
| `queued_request_id` | string | Body | 条件必填 | 目标 Followup 的 `request_id`，长度为 1–255 个字符；目标必须仍为 `accepted`。本次 Steer 使用新的 `request_id`，不传 `newMessage`。 |

### 调用示例

```http
POST /steer
Authorization: Bearer <token>
Content-Type: application/json

{
  "appName": "harness_agent",
  "userId": "reader-1",
  "sessionId": "report-1",
  "request_id": "steer-1",
  "newMessage": {
    "role": "user",
    "parts": [{"text": "请停止当前分析，改为只总结已核实的三项结论。"}]
  }
}
```

### 响应字段

| 字段 | 类型 | 位置 | 必返 | 说明 |
|-|-|-|-|-|
| `request_id` | string | Body | 是 | 本次 Steer 命令的去重标识。 |
| `action` | string | Body | 是 | 固定为 `steer`。 |
| `status` | string | Body | 是 | 首次受理为 `accepted`；重试返回已记录的当前状态。 |
| `reason` | string | Body | 否 | 命令被取消或失败时的原因；没有原因时省略。 |

### 响应示例

```json
{
  "request_id": "steer-1",
  "action": "steer",
  "status": "accepted"
}
```

首次受理返回 HTTP 202，相同命令重试返回 HTTP 200；输入是否已应用通过 `/run-control` 的 `request_result.status` 核对，生成结果继续从原 SSE 读取。使用 `queued_request_id` 时，原 Followup 记录变为 `cancelled`、`reason: steered`，由新的 Steer 记录承接消息。

### 错误响应

| HTTP 状态 | `detail` 或触发条件 | 处理方式 |
|---|---|---|
| 401、403 | Runtime 认证失败或 `user_mismatch`。 | 核对调用凭证与用户标识。 |
| 409 | `no_active_run`、`unsupported`、`waiting` 或 `run_stopping`。 | 查询运行状态；仅向支持控制且仍为 `running` 的执行提交。 |
| 409 | `request_id_conflict`。 | 重试保留相同命令和输入；新命令使用不同标识。 |
| 409 | `queued_input_not_found` 或 `queued_input_already_consuming`。 | 核对 Followup 标识及其状态；只提前应用尚为 `accepted` 的消息。 |
| 422 | `newMessage` 与 `queued_request_id` 未二选一、消息分片为空、字段类型错误或携带额外字段。 | 按参数表修正请求。 |
| 429 | `pending_inputs_full`，待处理输入总数已达上限。 | 等待已有输入被消费后再提交。 |

## POST /followup {#post-followup}

排队追加对话消息 · `FollowupRun`

向活动执行追加一条消息，等待当前 Runner invocation 的模型与工具循环结束后，在同一 Session 和原 `/run_sse` 连接中继续执行。Followup 本身不停止当前生成；后续 Steer 可以提前应用受理前已排队的消息。

当前实现最多保存五条尚未应用的 Followup，第六条返回 HTTP 429、`pending_inputs_full`。消息实际应用到模型后释放名额；重试已受理的相同命令不重复占用名额。

### 请求参数

| 字段 | 类型 | 位置 | 必填 | 说明 |
|-|-|-|-|-|
| `Authorization` | string | Header | 是 | 按 Runtime 认证模式提供；Bearer 部署使用 `Bearer <token>`。 |
| `Content-Type` | string | Header | 是 | `application/json`。 |
| `X-Session-Id` | string | Header | 否 | Runtime 返回过该值时原样回传。 |
| `appName` | string | Body | 是 | 与活动执行相同的应用名；兼容 `app_name`，须为非空字符串。 |
| `userId` | string | Body | 是 | 与活动执行相同的用户标识；兼容 `user_id`。身份认证部署要求与已验证的调用方一致。 |
| `sessionId` | string | Body | 是 | 与活动执行相同的会话 ID；兼容 `session_id`，须为非空字符串。 |
| `request_id` | string | Body | 是 | 本次追加消息的去重标识，长度为 1–255 个字符。 |
| `newMessage` | Content | Body | 是 | 追加消息，兼容 `new_message`；使用与 `/run_sse` 相同的 ADK Content 结构，不接受 `null`。 |
| `newMessage.role` | string or null | Body | 否 | 通常为 `user`；省略或为空时按 `user` 处理。 |
| `newMessage.parts` | Part[] | Body | 是 | 非空消息分片数组，支持文本和多模态内容；完整字段见[对话调用接口](chat.md#post-runagentsse)。 |
| `newMessage.parts[].text` | string or null | Body | 否 | 追加文本；仅发送媒体分片也可以。 |

### 调用示例

```http
POST /followup
Authorization: Bearer <token>
Content-Type: application/json

{
  "appName": "harness_agent",
  "userId": "reader-1",
  "sessionId": "report-1",
  "request_id": "followup-1",
  "newMessage": {
    "role": "user",
    "parts": [{"text": "当前分析完成后，请再列出需要补充的数据。"}]
  }
}
```

### 响应字段

| 字段 | 类型 | 位置 | 必返 | 说明 |
|-|-|-|-|-|
| `request_id` | string | Body | 是 | 本次 Followup 命令的去重标识。 |
| `action` | string | Body | 是 | 固定为 `followup`。 |
| `status` | string | Body | 是 | 首次受理为 `accepted`；重试返回已记录的当前状态。 |
| `reason` | string | Body | 否 | 命令被取消或失败时的原因；没有原因时省略。 |

### 响应示例

```json
{
  "request_id": "followup-1",
  "action": "followup",
  "status": "accepted"
}
```

首次受理返回 HTTP 202，相同 `request_id` 和消息重试返回 HTTP 200。执行进入终态并释放活动记录后，再次提交返回 409、`no_active_run`；可通过 `/run-control` 查询当前实例保留的最近执行记录。收到 Abort 后，尚未应用的 Followup 变为 `cancelled`、`reason: abort`，不再继续执行。

### 错误响应

| HTTP 状态 | `detail` 或触发条件 | 处理方式 |
|---|---|---|
| 401、403 | Runtime 认证失败或 `user_mismatch`。 | 核对调用凭证与用户标识。 |
| 409 | `no_active_run`、`unsupported`、`waiting` 或 `run_stopping`。 | 查询运行状态；仅向支持控制且仍为 `running` 的执行提交。 |
| 409 | `request_id_conflict`，同一标识的命令类型或消息不同。 | 重试保留原消息；新消息使用不同标识。 |
| 422 | `queued_request_id_requires_steer`，或消息、标识及字段不合法。 | Followup 只提交 `newMessage`，不传 `queued_request_id` 或 `streaming`。 |
| 429 | `pending_inputs_full`。 | 等待已有消息应用到模型并释放名额。 |
