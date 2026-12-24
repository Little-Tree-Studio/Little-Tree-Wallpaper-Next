# 小树壁纸公告系统

本文档说明资源仓库公告、插件公告提供器、按公告 ID 与时间“不再提醒”以及应用内展示行为。对应的资源仓库核心协议见资源仓库 `CORE_API.md`，插件清单与权限见 [`PLUGINS.md`](PLUGINS.md)。

## 1. 公告来源

公告由两个来源合并：

1. **资源仓库公告**：从当前资源仓库根地址读取核心公告接口（默认 `https://wallpaper.api.zsxiaoshu.cn/`，遵循设置的商店源地址）。
   - 语言索引：`core/announcement/lang/index.json`
   - 语言公告索引：`core/announcement/lang/{lang}/index.json`
   - 公告正文：`core/announcement/lang/{lang}/content/{id}.md`
2. **插件公告**：已启用且成功启动的插件通过 `ui.announcements` 权限与 `announcements` contribution 注册动作提供器，由宿主调用其 action 动态返回公告。

两个来源共用同一输出结构、排序和不再提醒状态；插件公告 ID 由宿主命名空间化为 `plugin:<插件 ID>:<公告 ID>`，避免与资源仓库公告冲突。

## 2. 资源仓库公告过滤与规范化

- 语言：`ui.language`（例如 `zh-CN`）转换为语言主标签（`zh`），在仓库语言列表中选择；不存在时回退 `zh`、`en` 或首个可用语言。
- 渠道：当前渠道集合由 `updates.channel` 与构建类型 `BUILD_TYPE` 组合去重（例如 `stable` + `beta`）；公告 `channel` 与集合有交集才显示。
- 时间：仅返回 `publish_date <= now < expiry_date` 的公告；无效时间字段记录警告并跳过。
- 优先级：`low` / `normal` / `high`，缺省 `normal`。
- 字段：`id`、`title`、`publish_date`、`expiry_date`、`priority`、`action_url`、`action_text`、`channel`、正文 Markdown。`action_url` 仅接受无凭据的 HTTP/HTTPS URL。
- 缓存：资源仓库公告在进程内缓存约 5 分钟；`refresh=true`（或前端刷新按钮）强制重新获取并更新缓存。
- 容错：仓库不可达、响应超限（2 MiB）、JSON 无效或正文失败不会影响插件公告返回；结果 `warnings` 包含简化错误信息。

## 3. 插件公告接口

插件在清单中声明：

```json
{
  "schema_version": 2,
  "permissions": ["ui.announcements"],
  "contributes": {
    "announcements": [
      {"id": "feed", "label": "插件公告", "action": "list-notices"}
    ]
  }
}
```

Python 入口注册 action：

```python
def setup(context):
    def list_notices(payload):
        return [{
            "id": "welcome-2026",
            "title": "插件公告",
            "content_markdown": "支持 **Markdown** 正文。",
            "priority": "high",
            "publish_date": "2026-01-01T00:00:00Z",
            "expiry_date": "2027-01-01T00:00:00Z",
            "action_url": "https://example.com/details",
            "action_text": "查看详情"
        }]
    context.register_action("list-notices", list_notices)
```

- 启用时校验 `ui.announcements` 权限、descriptor 的 `label`/`action` 及 action 引用；宿主只调用 `started` 且无错误的插件。
- 宿主传入 payload：`{"language": "zh", "channels": ["stable", "beta"], "now": "2026-12-25T00:00:00Z"}`。
- action 返回数组或 `{"announcements": [...]}`；每个提供器最多读取前 20 条。
- 公告字段：
  - `id`（必填）：`[A-Za-z0-9][A-Za-z0-9._-]{0,79}`，宿主转换为 `plugin:<plugin_id>:<id>`；
  - `title`（必填）：≤200；
  - `content_markdown`：≤20000，安全 Markdown（禁用原始 HTML）；
  - `publish_date`、`expiry_date`：可选 ISO 8601；提供时参与时间过滤；
  - `priority`：`low` / `normal` / `high`，默认 `normal`；
  - `action_url`（HTTP/HTTPS ≤500）与 `action_text`（≤40）；
  - `channel`：可选渠道列表；提供时需与当前渠道集合有交集，省略表示所有渠道。
- action 抛错、超时（30 秒）或返回无效结构时不影响其他公告，错误记录在日志/异常报告，并在结果 `warnings` 中提示。插件禁用、重载、卸载后其公告不再返回。

## 4. 按 ID 与时间不再提醒

宿主持久化忽略记录在配置目录的 `announcements.json`：

```json
{
  "schema_version": 1,
  "dismissals": {
    "20251025-01": {
      "dismissed_at": "2026-12-25T00:00:00Z",
      "until": null
    },
    "plugin:com.example.counter:welcome-2026": {
      "dismissed_at": "2026-12-25T00:00:00Z",
      "until": "2027-01-01T00:00:00Z"
    }
  }
}
```

- `until: null` 表示永久不再提醒。
- `until` 为未来 ISO 8601 时间时，在该时间之前隐藏，到期后自动重新显示并清理该记录。
- 记录按完整公告 ID 保存；资源仓库公告使用原始 ID，插件公告使用命名空间化的完整 ID。
- 过期或被清理的时间记录会自动移除；最多保留 500 条历史忽略记录。
- 所有状态写入使用同目录临时文件与原子替换，并由进程内锁保护。
- RPC：
  - `get_announcements(refresh=false, include_dismissed=false)`：返回当前有效的公告；默认过滤掉仍处于不再提醒状态的项，`include_dismissed=true` 时返回并附带 `dismissed` / `dismissed_until`。
  - `dismiss_announcement(announcement_id, until=null)`：按 ID 设置永久或指定时间前不再提醒；`until` 必须晚于当前时间，无效参数返回错误。

## 5. 应用内展示

- **全局公告条**：位于主布局顶部（Layout），展示当前优先级最高的一条有效公告，包含来源标签、标题、“查看”和“不再提醒”；其他公告数量显示为 `+N`。
- **资源商店公告面板**：资源商店页顶部独立卡片列出全部有效公告，可逐条“查看”、“7 天内不再提醒”或“不再提醒”，并提供刷新按钮。
- **公告详情弹窗**：显示标题、优先级、来源（资源仓库或插件名称）、发布时间/截止时间、Markdown 正文、操作链接、7 天内不再提醒与永久不再提醒。
- **重要公告弹窗**：应用会话首次获取到未忽略且 `priority = high` 的公告时自动打开一次弹窗；关闭后本次会话不重复自动弹出。
- 插件启用/停用/重载/安装与移除后，前端会通过 `PLUGIN_REGISTRY_CHANGED_EVENT` 刷新公告列表。
- 公告正文、标题和来源均由宿主渲染，Markdown 禁用原始 HTML，插件不能注入前端脚本。
