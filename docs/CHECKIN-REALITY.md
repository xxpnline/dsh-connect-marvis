# 签到能力真实性说明（CHECKIN-REALITY）

本文件回答一个问题：**这个插件能不能替你在 Marvis 里“签到领积分”？**

答案：**不能，Marvis 没有签到接口。** 插件不会伪造签到，也不会把“生成了每日快照”
写成“已签到”。`marvis daily` 只是把当天的余额与用量落一份快照，方便你回看。

## 1. 实测证据（2026-11-23，本机 gateway）

### 1.1 gateway 只暴露 31 个 action，其中没有签到/领积分

对未知 action 的拒绝会把完整白名单原样返回，这是 gateway 自己的输出：

```bash
timeout 60 node --input-type=module -e "
import {homedir} from 'node:os'; import {join} from 'node:path';
import {resolveToken} from './plugins/dsh-connect-marvis/lib/tokens.js';
import {normalizeConfig} from './plugins/dsh-connect-marvis/lib/config.js';
import {Gateway} from './plugins/dsh-connect-marvis/lib/gateway.js';
const home=process.env.DSH_HOME||join(homedir(),'.dsh'); const config=normalizeConfig({});
const t=await resolveToken({config,home});
const g=new Gateway({host:t.host??config.gatewayHost,port:t.port??config.gatewayPort,token:t.token});
await g.connect();
for (const action of ['token.checkin','token.signin','user.checkin']) {
  try { console.log(action, 'OK', await g.request(action,{}, {timeoutMs:8000})) }
  catch (e) { console.log(action, 'ERR', e.code, String(e.detail??'').slice(0,120)) }
}
await g.close();
"
```

输出（三个候选 action 全部不存在）：

```text
token.checkin ERR MARVIS_AUTH invalid_action: Unknown action: 'token.checkin'. Valid actions: [...]
token.signin  ERR MARVIS_AUTH invalid_action: Unknown action: 'token.signin'. Valid actions: [...]
user.checkin  ERR MARVIS_AUTH invalid_action: Unknown action: 'user.checkin'. Valid actions: [...]
```

解析后的完整白名单与判定结果落盘在
`H:/DeepSeek Harness/.dsh-tmp/marvis-plan/artifacts/v02/usage/gateway-actions.json`：

```json
{
  "actionCount": 31,
  "hasCheckin": false,
  "probes": {
    "token.checkin": "MARVIS_AUTH",
    "token.signin": "MARVIS_AUTH",
    "user.checkin": "MARVIS_AUTH"
  }
}
```

31 个 action 里与账号有关的只有 `user.get_credentials` / `user.login` / `user.logout`，
与额度有关的只有 `token.wallet` / `token.usage_logs` / `token.conversation_usage` /
`token.conversations_usage`。没有任何“领取 / 签到 / 奖励”语义的 action。

### 1.2 钱包结构里没有“可领取”字段

`token.wallet` 的实测返回（见 `artifacts/gate0/gate0-feasibility.json`、
`artifacts/v02/unit/wallet-shape.json`）字段为：

```text
avail_tokens, frozen_tokens, openid, remaining_tokens, saved_tokens,
status, total_cost, total_tokens, used_tokens
```

`avail_tokens` 已经是可用余额，`remaining_tokens` 是套餐剩余；没有 `pending`、
`claimable`、`checkin_reward` 一类字段可以“领”。

### 1.3 用量接口只读

`token.usage_logs` 需要传 `{}`（实测），返回 20 条 item、6 个日期，字段为
`agent_tag,input_tokens,log_date,output_tokens,total_tokens`，全部字符串；没有写入/领取能力。

## 2. 为什么 workbuddy 有 daily-checkin，而这个插件没有

workbuddy 的 `daily-checkin` 属于它自己的 billing 服务（账号体系、签到、邀请返利
都在那套服务里），**不是 Marvis 的接口**。本插件只通过 Marvis gateway 的 action
工作，因此不能借用 workbuddy 的服务去“签到”。

## 3. 插件实际提供什么

- `dsh-connect-marvis wallet`：读 `token.wallet`，输出 `avail/total/used`。
- `dsh-connect-marvis stats --days 7`：读 `token.usage_logs`，输出近 N 天用量、
  `source`（`usage_logs` / `wallet_delta` / `none`）、`estimatedDaysLeft`
  （观测不足 2 天时为 `null`，不外推）。
- `dsh-connect-marvis daily`：把当天钱包 + 用量落一份快照；同一天再跑返回
  `created:false`，不覆盖。
- 快照里的 `checkin` 字段固定是：

```json
{ "supported": false, "reason": "Marvis has no sign-in API", "evidence": "docs/CHECKIN-REALITY.md" }
```

这是**如实标注“不支持”**，不是“签到成功”。
