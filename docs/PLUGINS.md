# 小树壁纸插件开发

本文档对应插件清单 `schema_version: 2`（同时接受并自动规范化旧版 `schema_version: 1` 清单）、Python 插件接口 `PluginContext.api_version = 1`，以 `backend/plugins/validation.py`、`context.py` 和 `manager.py` 的当前行为为准。完整可打包示例位于 `examples/plugins/complete-example/`。

## 1. 架构与信任边界

插件由三个层次组成：

- `.ltp` 包：安装和升级时使用的 ZIP 文件。
- `plugin.json`：声明身份、权限和受限 UI contribution。
- Python 入口：启用时由 `PluginManager` 载入应用进程，并通过 `PluginContext` 注册动作和生命周期对象。

**插件是受信任的进程内 Python 代码。安装和启用插件前必须由用户明确确认信任其来源和代码。** 插件与应用具有相同的操作系统用户权限，可以导入 Python 模块、访问文件、网络、进程和环境变量。清单中的 `permissions` 只校验 UI contribution 是否经过声明，不是操作系统权限控制，也不是沙箱。

包校验可以阻止目录穿越、符号链接、原生可执行文件和部分错误资源，但不能证明 Python 代码安全。当前实现没有签名或发布者认证、依赖自动安装、虚拟环境、进程隔离、网络隔离、热加载 JavaScript，也不接受 JavaScript 文件。

宿主为插件提供应用内诊断能力：`context.logger` 输出会写入每插件独立的内存环形日志，生命周期、动作和事件异常会记录为结构化异常报告，调试接口可读取设置快照、存储统计和已注册动作。这些能力用于本地开发排查，不是崩溃转储、远程遥测或安全审计系统；日志和异常报告仅保存在内存中，应用退出或插件移除后不会保留。

## 2. 安装与生命周期工作流

宿主管理层使用 `PluginManager` 完成以下流程：

1. 用户选择 `.ltp` 并确认信任来源。
2. `install_package(path)` 读取整个包、计算 SHA-256、校验 ZIP 和清单，再原子地替换插件安装目录，并写入 `.install.json` 元数据（哈希、来源、安装/更新时间、版本与前一版本）。新安装插件默认禁用。
3. `update_plugin_package(id, path)` 用于界面上的定向更新：要求插件已安装且已停用，校验包内清单 ID 与目标 ID 一致，保留插件数据、设置与缓存目录；返回 `change`（`installed` / `updated` / `reinstalled` / `downgraded`）、`previous_version` 与 `permission_changes`。
4. `set_enabled(id, True)` 载入模块，调用 `setup(context)`，再调用返回对象的可选 `on_start(context)`。只有全部完成并通过动作引用检查后，插件才进入 `started` 状态。
5. `set_enabled(id, False)` 调用可选 `on_stop(context)`，随后撤销该次运行的 `PluginContext`，移除运行时模块、动作和 contribution 快照，但保留插件文件与持久设置。
6. `remove(id)` 只允许删除已禁用插件，并同时删除其安装目录、数据、配置和缓存目录。

应用启动时，管理器从配置中的启用列表发现插件；宿主调用 `start_enabled()` 后逐个启动，单个插件失败不会阻止其他插件。`reload(id)` 会先停止并卸载，再按启用状态重新载入。应用关闭时 `shutdown()` 停止所有已启动插件。

升级前必须先禁用插件。相同或更高版本可以覆盖安装；降级默认拒绝，宿主只有显式传入 `allow_downgrade=True` 才能降级。安装过程保留已有的启用状态，但由于启用插件不能升级，正常升级时该状态为禁用。更新会保留 `installed_at` 并刷新 `updated_at`，同时保留数据、配置和缓存目录。不要把重载理解为 JavaScript 热更新：它只是重新执行 Python 入口并重建运行时状态。

应用内「插件管理」支持本地 `.ltp` 定向更新与资源商店更新检查：`check_plugin_updates()` 仅匹配已安装插件 ID 与商店插件资源 ID，并比较版本；商店更新必须先停用插件，操作前再次确认信任，更新完成后仍需重新确认才能启用。

## 3. `.ltp` 格式与限制

`.ltp` 本质是 ZIP，路径分隔符统一为 `/`。`plugin.json` 必须位于压缩包根目录；入口模块可以位于子目录。允许的文件只有：

- 根目录的 `plugin.json`。
- 扩展名为 `.py` 的 Python 源文件。
- `.gif`、`.jpeg`、`.jpg`、`.png`、`.webp` 图片；安装校验会检查文件头，WebP 还会检查 `WEBP` 标记。

不允许绝对路径、Windows 驱动器路径、空路径段、`.`、`..`、反斜杠、NUL、大小写不敏感的重复路径、加密条目、符号链接、特殊文件、带可执行权限的 ZIP 文件，以及脚本、字节码、原生库或安装包等可执行格式。ZIP 只接受 Stored 或 Deflate 压缩。

限制如下：

| 项目 | 限制 |
| --- | ---: |
| `.ltp` 压缩后大小 | 10 MiB |
| 解压后文件总大小 | 20 MiB |
| ZIP 条目数 | 256 |
| 单文件大小 | 4 MiB |
| `plugin.json` | 64 KiB |
| 包内路径长度 | 240 字符 |
| 通用 JSON 值 | 256 KiB |
| action payload | 64 KiB |
| action result | 256 KiB |
| 单条 style CSS | 64 KiB |
| 单个页面或 overlay 的 block 总数 | 64 |
| block 嵌套深度 | 3 |
| 单个表格 block | 1–8 列、最多 50 行 |
| 单个表单 block | 1–16 个字段 |
| `settings.json` | 256 KiB |
| 每插件内存日志 | 最近 200 条，单条最长 4000 字符 |
| 每插件结构化异常报告 | 最近 20 条，单条堆栈最长 8000 字符 |
| 调试存储统计 | 每个目录最多扫描 5000 个条目，超出标记 `truncated` |
| `metadata.summary` | 240 字符 |
| `metadata.description` | 2000 字符（Markdown） |
| `metadata.release_notes` | 4000 字符（Markdown） |
| `metadata.tags` | 最多 16 个，每个 ≤32 字符 |
| `metadata.icon` / `screenshots` | 可选包内静态图片；截图最多 6 张 |
| `metadata.privacy.summary` | 1000 字符 |
| 隐私 `local_data` / `network_destinations` / `third_parties` | 最多 16 / 16 / 8 项 |
| 元数据 URL | 最长 500 字符（网络目的地 300 字符） |

安装元数据 `.install.json` 由宿主生成，不应放进源目录或包中。安装时包会被整体读入内存；不要接近限制制作不必要的大资源。

## 4. 完整清单示例

下面的示例覆盖所有扩展点并使用 schema_version 2 元数据。为便于阅读缩短了页面 block；可直接运行的完整版见 `examples/plugins/complete-example/plugin.json`。

```json
{
  "schema_version": 2,
  "id": "com.example.counter",
  "version": "1.0.0",
  "entrypoint": "module.py:setup",
  "metadata": {
    "name": "计数器示例",
    "summary": "演示插件 API 的计数器与小组件。",
    "description": "演示声明式 UI、动作和持久设置。",
    "author": {"name": "Example Author", "url": "https://example.com"},
    "license": "MIT",
    "links": {
      "homepage": "https://example.com/counter",
      "repository": "https://github.com/example/counter"
    },
    "tags": ["计数器", "示例"],
    "release_notes": "首个版本。",
    "privacy": {
      "summary": "仅在本机保存插件设置，不收集数据，不访问网络，不与第三方共享。",
      "collects_personal_data": false,
      "collects_usage_data": false,
      "shares_data_with_third_parties": false,
      "network_access": false,
      "local_data": [
        {"name": "计数器设置", "purpose": "保存计数和面板配置", "location": "settings"}
      ],
      "network_destinations": [],
      "third_parties": [],
      "last_updated": "2026-12-25"
    }
  },
  "permissions": [
    "ui.announcements",
    "ui.buttons",
    "ui.global_style",
    "ui.home_cards",
    "ui.navigation",
    "ui.overlay",
    "ui.pages",
    "ui.resource_pages",
    "ui.theme",
    "ui.widgets"
  ],
  "contributes": {
    "announcements": {
      "id": "notices",
      "label": "计数器公告",
      "action": "list-notices"
    },
    "pages": {
      "id": "home",
      "label": "计数器",
      "route": "/plugins/com.example.counter",
      "blocks": [
        {"type": "heading", "text": "计数器", "level": 1},
        {"type": "alert", "title": "提示", "text": "按钮会调用 increment 动作。", "tone": "info"},
        {"type": "button", "label": "+1", "action": "increment", "payload": {"step": 1}, "variant": "primary"}
      ]
    },
    "resource_pages": {
      "id": "resources",
      "label": "计数资源",
      "route": "/plugins/com.example.counter/resources",
      "blocks": [{"type": "text", "text": "资源区内容"}]
    },
    "navigation": {"id": "nav", "label": "计数器", "page": "home", "location": "sidebar"},
    "buttons": {"id": "quick-add", "label": "快速 +1", "action": "increment", "location": "global"},
    "overlays": {
      "id": "notice",
      "label": "状态悬浮层",
      "className": "counter-overlay",
      "blocks": [{"type": "text", "text": "插件正在运行"}]
    },
    "home_cards": {
      "id": "home-card",
      "label": "计数器卡片",
      "description": "主页上的计数器快捷入口",
      "blocks": [
        {"type": "text", "text": "来自插件的声明式主页卡片"},
        {"type": "button", "label": "+1", "action": "increment", "payload": {"step": 1}}
      ]
    },
    "widgets": {
      "id": "counter-widget",
      "label": "计数器小组件",
      "default_size": {"width": 28, "height": 20},
      "blocks": [
        {"type": "table", "columns": [{"key": "name", "label": "项目"}, {"key": "value", "label": "值", "align": "right"}], "rows": [{"name": "计数", "value": "{{counter}}"}]}
      ]
    },
    "styles": [
      {"id": "scoped", "scope": "plugin", "css": ".counter-overlay { width: 100%; }"},
      {"id": "global", "scope": "global", "css": ":root { --counter-installed: 1; }"}
    ],
    "theme": {
      "id": "tokens",
      "label": "计数器变量",
      "variables": {"--counter-accent": "#16845b"}
    }
  }
}
```

每个 contribution kind 可以写成单个对象或对象数组；校验后都会规范化为数组。未知 contribution kind 会被拒绝。`location`、`position`、`fixed` 和 `className` 等宿主字段也会经过类型和值校验，不能用于注入任意布局或脚本。

### 顶层字段完整参考（schema_version 2）

| 字段 | 必填 | 规则 |
| --- | --- | --- |
| `schema_version` | 是 | 整数 `2`；旧插件可使用 `1`，但会被规范化并标记隐私声明未提供。布尔值不算整数。 |
| `id` | 是 | 最长 128；小写字母和数字组成的段，可用 `.`、`_`、`-` 分隔，不能连续或位于首尾。推荐反向域名。 |
| `version` | 是 | 1 至 4 段非负十进制整数，可带一个以 `-` 或 `+` 开始的字母数字后缀，例如 `1.2.0-beta.1`。最长 64。 |
| `entrypoint` | 否 | 默认 `module.py:setup`；格式为安全相对路径 `path/module.py:callable`，最长 200，文件必须存在。 |
| `metadata` | 是 | 结构化展示、开发者、链接和隐私元数据对象，见下表。v2 禁止旧版顶层 `name` / `description` / `author` 字段。 |
| `permissions` | 是 | 字符串数组，不可重复，只能使用支持的权限。可以为空。 |
| `contributes` | 是 | 对象，为空或只包含支持的扩展点；每个 descriptor 使用宿主 schema 校验。 |

清单必须是 UTF-8 JSON，只允许有限 JSON 数值，不接受 `NaN`、`Infinity`。v2 清单只允许上述顶层字段，未知字段会被拒绝，以便及早发现拼写错误。

### `metadata` 字段参考

| 字段 | 必填 | 规则 |
| --- | --- | --- |
| `name` | 是 | 非空，最长 120。 |
| `summary` | 是 | 一句话简介，非空，最长 240；显示在插件卡片和详情页头部。 |
| `description` | 是 | 非空，最长 2000；详情页按 Markdown 安全渲染（禁用原始 HTML）。 |
| `author` | 是 | 对象：`name` 必填 ≤160；可选 `url`（HTTP/HTTPS，不允许内嵌凭据）和 `email`（有效邮箱，≤200）。 |
| `license` | 是 | 非空，最长 80；推荐 SPDX 标识，例如 `MIT`、`Apache-2.0`、`AGPL-3.0-only`。 |
| `links` | 否 | 对象，可含 `homepage`、`repository`、`issues`，均为 HTTP/HTTPS URL（≤500）。 |
| `tags` | 否 | 最多 16 个非空字符串，每个 ≤32，不可重复。 |
| `icon` | 否 | 包内安全图片路径（`.png` / `.jpg` / `.jpeg` / `.gif` / `.webp`），文件必须存在。 |
| `screenshots` | 否 | 最多 6 张包内安全图片路径，重复路径会被拒绝。 |
| `release_notes` | 否 | 当前版本更新说明，Markdown，最长 4000。 |
| `privacy` | 是 | 结构化隐私使用声明，见下一节。 |

元数据链接只允许 `http://` 或 `https://`，不接受 `javascript:`、`data:`、`file:` 或带用户名密码的 URL。`icon` 与 `screenshots` 在插件安装后即可由宿主只读图片路由读取（无需启用插件），但仍必须位于插件包内且通过图片签名校验。

### `metadata.privacy` 开发者隐私使用声明

`privacy` 是 v2 清单的必填对象，用于向用户说明插件如何处理数据。宿主只校验声明结构和一致性，**不会审核或验证声明的真实性**；详情页会向用户明确显示这一点。

| 字段 | 必填 | 规则 |
| --- | --- | --- |
| `summary` | 是 | 非空，最长 1000；概括数据收集、本地存储、网络和共享情况。 |
| `collects_personal_data` | 是 | 布尔值；是否收集个人数据。 |
| `collects_usage_data` | 是 | 布尔值；是否收集使用统计或遥测数据。 |
| `shares_data_with_third_parties` | 是 | 布尔值；是否与第三方共享数据。 |
| `network_access` | 是 | 布尔值；插件是否访问网络。 |
| `local_data` | 否 | 最多 16 项：`{name ≤80, purpose ≤300, location}`；`location` 必须是 `settings`、`plugin_data`、`cache`、`install_directory` 或 `other`。 |
| `network_destinations` | 否 | 最多 16 项：`{destination, purpose ≤200}`；`destination` 必须是 HTTP/HTTPS URL（≤300）。 |
| `third_parties` | 否 | 最多 8 项：`{name ≤120, purpose ≤200, url?}`；`url` 必须是 HTTP/HTTPS URL。 |
| `policy_url` | 否 | HTTP/HTTPS 隐私政策链接（≤500）。 |
| `last_updated` | 否 | `YYYY-MM-DD` 有效日期。 |

一致性规则：

- `network_access: true` 必须至少声明一个 `network_destinations`；`false` 时不得声明目的地。
- `shares_data_with_third_parties: true` 必须至少声明一个 `third_parties` 项；`false` 时不得声明第三方。
- 声明中的布尔值必须是 JSON 布尔，不接受 `0` / `1` / `"false"`。
- 开发者修改隐私行为时，应同步更新 `version`、`privacy.summary`、相关声明和 `last_updated`。

### 旧版 `schema_version: 1` 兼容与迁移

宿主继续接受旧版平铺字段 `name`、`description`、`author`（字符串），以便已安装插件升级前继续运行。载入或安装后会统一返回 **schema v2 规范化对象**：

- `schema_version` 变为 `2`，原始字段移入 `metadata`。
- `metadata.summary` 取旧 `description`（超过 240 字符会截断）。
- `metadata.author` 为 `{"name": 旧 author}`，`license` 为空，`links` 为空对象，`tags` 与 `screenshots` 为空数组。
- `metadata.privacy` 标记 `declared: false`，四个布尔字段均为 `null`，并给出“未提供结构化隐私声明”的提示；插件详情页会显示旧版警告。
- v1 不进行 `metadata.privacy` 必填校验；新插件必须直接使用 schema_version 2。

## 5. 权限

| 权限 | 允许的 contribution |
| --- | --- |
| `ui.announcements` | `announcements` |
| `ui.buttons` | `buttons` |
| `ui.global_style` | `styles` 中的 `scope: "global"` |
| `ui.home_cards` | `home_cards` |
| `ui.navigation` | `navigation` |
| `ui.overlay` | `overlays` |
| `ui.pages` | `pages` |
| `ui.resource_pages` | `resource_pages` |
| `ui.theme` | `theme` |
| `ui.widgets` | `widgets` |

`styles` 的默认 `scope` 是 `plugin`，不要求权限。权限必须由清单显式声明；运行时 `context.contribute()` 也使用同一权限集合校验。权限不会限制 Python 代码访问主机，因此用户信任确认不能省略。

## 6. 扩展点

所有 descriptor 都必须有 `id`。ID 最长 80，使用与插件 ID 相同的小写 slug/反向域名规则。每个 kind 内不能重复 ID，`pages` 与 `resource_pages` 之间也不能重名。

### `pages` 与 `resource_pages`

两者都需要：

- `label`：非空显示文字，最长 120。
- `route`：必须位于 `/plugins/<插件 ID>` 命名空间，最长 240；不能含 `..`、百分号、重复斜线或末尾斜线。启用时会拒绝与其他插件重复的路由。
- `blocks`：可省略，默认空数组；格式见下一节。

后端对两者使用相同 block 校验。`resource_pages` 表达“由资源区域承载”的语义，具体入口、布局和路由挂载由宿主前端决定。

### `navigation`

需要 `label`，并至少提供以下一项：

- `route`：直接导航到合法内部路由。
- `page`：引用同一插件在 `pages` 或 `resource_pages` 声明的 ID；未知引用会被拒绝。

若同时提供两者，后端会同时保留。`location: "sidebar"` 等额外布局元数据不由后端验证，只有宿主支持时才产生效果。

### `buttons`

需要 `label` 和 `action`。`action` 必须引用插件启用期间注册的动作；可选 `payload` 必须是 JSON 兼容值且不超过 64 KiB。宿主触发按钮时调用该动作。全局按钮位置属于宿主布局约定，示例使用 `location: "global"`。

### `announcements`

需要 `ui.announcements` 权限，向宿主的公告中心注册一个插件公告提供器。descriptor 包含：

- `id`：提供器 ID，最长 80。
- `label`：非空显示名称，最长 120。
- `action`：必须引用插件启用期间注册的 action；启用时会校验引用存在。

宿主在获取公告（`get_announcements`）且插件处于 `started` 状态时调用该 action，传入 payload：

```json
{"language": "zh", "channels": ["stable", "beta"], "now": "2026-12-25T00:00:00Z"}
```

action 可以返回公告数组，或 `{"announcements": [...]}`。每条公告支持：

| 字段 | 必填 | 规则 |
| --- | --- | --- |
| `id` | 是 | ASCII 标识符 `[A-Za-z0-9][A-Za-z0-9._-]{0,79}`；宿主会命名空间化为 `plugin:<插件ID>:<id>`，用于按 ID 存储不再提醒状态。 |
| `title` | 是 | 非空，最长 200。 |
| `content_markdown` | 否 | Markdown 正文，最长 20000 字符；由宿主安全渲染，禁用原始 HTML。 |
| `publish_date` / `expiry_date` | 否 | ISO 8601；提供时宿主按当前时间过滤，过期或不处于发布窗口的公告不会显示。 |
| `priority` | 否 | `low` / `normal` / `high`，默认 `normal`；`high` 可在应用内触发重要公告弹窗。 |
| `action_url` / `action_text` | 否 | 操作链接必须是 HTTP/HTTPS URL（最长 500），文字最长 40。 |
| `channel` | 否 | 渠道列表；提供时仅与当前渠道集合有交集才显示，省略表示所有渠道。 |

action 抛错、超时（30 秒）或返回无效结构时不会影响系统公告与其他插件公告，会在结果 `warnings` 中提示并记录插件调用错误。插件停用、重载或失败时其公告提供器不会出现在结果中；已保存的按 ID 不再提醒记录仍保留。插件公告与资源仓库公告使用同一按 ID/时间忽略机制，详见 [`ANNOUNCEMENTS.md`](ANNOUNCEMENTS.md)。

### `overlays`

需要 `label`，可包含 `blocks`。`position` 可选 `top-left`、`top-right`、`bottom-left`、`bottom-right`，由宿主固定定位并限制尺寸；插件 CSS 不能自行改变浮层的宿主定位。

### `home_cards`

向主页贡献一张卡片，需要 `label`，可选 `description`（最长 500，用于设置页说明）：

- `blocks`：与页面相同的声明式 block，主页是交互区域，允许使用 `button` 与 `form` block 调用插件动作。
- 卡片与内置主页卡片共享统一背景层（由主题「主页卡片」设置控制），并出现在 设置 → 主页 的卡片列表中，用户可调整显隐与顺序。
- 宿主用 `插件ID:卡片ID` 标识每张卡片；插件停用后其卡片自动从主页消失，用户此前的显隐与顺序配置会保留，重新启用后恢复。

### `styles`

需要非空 `css`，UTF-8 大小不超过 64 KiB。`scope` 可为：

- `plugin`：默认值，表达样式只用于插件 UI。
- `global`：表达全局样式，必须声明 `ui.global_style`。

`scope: "plugin"` 由宿主包装进对应 `data-plugin-id` 的 CSS `@scope`，并禁止任何 `@` at-rule，避免注册全局字体、动画或属性。`scope: "global"` 需要高风险权限并按原样注入，因此仍应保持最小化，且必须审查其中的选择器与资源引用。

### `theme`

需要 `label` 和 `variables`。`variables` 最多 128 项；键必须是以 `--` 开头、最长 80 的 CSS 自定义属性名；值只能是字符串或非布尔数字，并拒绝反斜线、注释、at-rule 和标签字符等危险语法。变量在宿主主题之后挂载，禁用插件时移除。建议使用带插件 ID 的变量前缀，避免覆盖 HeroUI 或用户主题变量。

## 7. 页面 block

页面、overlay 和小组件使用同一组声明式 block。它们是 JSON 数据，不是 HTML，也不能携带 JavaScript。每个 descriptor 最多 64 个 block，计数包含嵌套 block，嵌套深度最多 3。

### `widgets`

`widgets` 允许插件向动态壁纸的小组件抽屉注册桌面组件。它需要 `ui.widgets` 权限，并继续使用宿主支持的声明式 block，不允许注入 HTML 或前端 JavaScript。

```json
{
  "id": "weather-card",
  "label": "天气卡片",
  "description": "显示插件提供的天气摘要",
  "default_size": {"width": 28, "height": 20},
  "settings": [
    {
      "key": "city",
      "label": "城市",
      "type": "select",
      "default": "beijing",
      "options": [
        {"value": "beijing", "label": "北京"},
        {"value": "shanghai", "label": "上海"}
      ]
    }
  ],
  "refresh": {"action": "refresh-weather", "interval_seconds": 900},
  "blocks": [
    {"type": "heading", "text": "{{city}}天气", "level": 3},
    {"type": "metric", "label": "当前温度", "value": "{{temperature}}°", "unit": "C"}
  ]
}
```

`default_size.width` 和 `default_size.height` 使用桌面百分比，范围均为 8 到 100。桌面背景层不接收鼠标交互，因此小组件不能包含 `button` 或 `form` block；刷新动作返回的动态 block 列表也会在宿主前端递归过滤交互类型和未知类型。`alert`、`table` 等静态 block 可以在小组件中使用。

#### `settings`（可选）

声明用户可在小组件编辑器中调整的设置项，最多 16 项；`key` 需匹配 `^[A-Za-z0-9_]+(\.[A-Za-z0-9_]+)*$` 且最长 64，`label` 非空且最长 80。每个设置项的 `type` 支持：

| `type` | 附加字段 |
| --- | --- |
| `text` / `textarea` | `default`（字符串 ≤500）、`placeholder`、`help`（≤200）、`maxLength`（1–1000）。 |
| `number` | `default`（有限数字）、`min`、`max`、`step`（有限数字，`min < max`、`step > 0`）。 |
| `switch` | `default`（布尔值）。 |
| `select` | `options` 1–12 项，每项 `{value, label}` 均 ≤80 且 value 不可重复；`default` 必须是其中一个 value。 |
| `slider` | 同 `number`，缺省边界为 0–100、步长 1。 |
| `color` | `default` 必须是 `#RRGGBB`。 |
| `date` | `default` 为 `YYYY-MM-DD` 字符串。 |

实例设置保存在宿主场景中（键 ≤32、字符串值 ≤500、总序列化 ≤4 KiB），并通过刷新动作回传给插件。

#### `refresh`（可选）

```json
{"action": "refresh-weather", "interval_seconds": 900, "payload": {"units": "metric"}}
```

宿主会按 `interval_seconds`（15–86400，缺省 300）周期调用该 action，`payload` 可选且 ≤64 KiB。调用时宿主会合并传入 `{...payload, settings: {...}}`。action 的返回值可以是：

- 数组：直接作为新的 block 列表渲染（宿主会递归过滤未知类型、`button`、`form`，并限制总 block 数与嵌套深度）；
- 对象包含 `data` 对象（如 `{"data": {...}}` 或 `{"blocks": [...], "data": {...}}`）：`data` 对象作为绑定数据，若同时提供 `blocks` 数组则一并替换 block；
- 其他对象：对象本身作为绑定数据合并到上下文；若需要替换动态 block，请返回 `blocks` 数组或上述 `data` 包装对象。

#### 数据绑定

block 的文本字段支持 `{{path}}` 模板插值，路径以点号访问刷新数据与设置项（设置项可省略前缀直接写 `{{city}}`）。未匹配到数据时保留原样显示，方便调试。返回数据仍受 action 结果 256 KiB 限制。

| `type` | 字段与规则 |
| --- | --- |
| `text` | `text` 必填、非空、最长 4000。 |
| `heading` | `text` 同上；`level` 可省略，默认 2，只能为 1 至 6。 |
| `image` | `src` 是包内安全相对图片路径且文件必须存在；`alt` 可选，最长 300。 |
| `card` | `title` 可选、最长 200；`blocks` 可选并递归使用本表。 |
| `button` | `label` 必填、最长 120；`action` 必须引用已注册动作；`payload` 可选，最大 64 KiB；`variant` 可选 `primary`/`secondary`/`tertiary`/`ghost`/`outline`/`danger`/`danger-soft`；`size` 可选 `sm`/`md`/`lg`；`fullWidth` 可选布尔。页面、主页卡片和悬浮层可用，小组件中禁止。 |
| `divider` | 无必填附加字段。 |
| `metric` | `value` 必填、≤200（支持模板）；`label` ≤200、`unit` ≤24 可选；`size` 为 `sm`/`md`/`lg`，`align` 为 `left`/`center`/`right`。 |
| `progress` | `value` 为 0–100 数字或 ≤64 的模板字符串；`label` ≤200、`unit` ≤24 可选。 |
| `time` | 宿主渲染的实时时钟；`format` 为 `time`/`date`/`datetime`，`use24Hour` 布尔，`label` ≤80。 |
| `badge` | `text` 必填 ≤120；`tone` 为 `neutral`/`success`/`warning`/`danger`/`info`。 |
| `rows` | `items` 1–12 项，每项 `{label ≤120, value ≤200, emphasis?}`。 |
| `columns` | `blocks` ≤6 个子 block，横向排列。 |
| `alert` | `text` 必填、非空、≤2000；`title` 可选≤120；`tone` 可选 `info`/`success`/`warning`/`danger`，默认 `info`。支持模板。小组件和页面均可用。 |
| `table` | `columns` 1–8 项 `{key, label, align?}`，`rows` 0–50 项对象；列键必须为 ASCII 标识符且唯一，行只能使用已声明列键；单元格为字符串/数字/布尔/null（字符串≤1000）；`caption` 可选≤200。支持模板。小组件和页面均可用。 |
| `form` | `action` 必填且必须引用已注册动作；`fields` 1–16 项，复用小组件设置字段结构并可额外声明 `required: true`；`title` ≤120、`description` ≤500、`submitLabel`/`successMessage` ≤120、`payload` 为 JSON 对象且≤64 KiB、`resetOnSuccess` 布尔。页面、主页卡片和悬浮层可用，小组件中禁止。 |

图片 `src` 只能指向 `.gif`、`.jpeg`、`.jpg`、`.png`、`.webp`。不要使用绝对路径、URL、Data URL 或 `..`。当前完整示例不需要图片，因此没有附带占位资源。

### `alert` 示例

```json
{
  "type": "alert",
  "title": "同步状态",
  "text": "已连接到本地数据源。",
  "tone": "info"
}
```

`tone` 对应宿主的语义警告/成功/危险提示样式；`title` 和 `text` 在小组件刷新上下文中支持 `{{path}}` 模板。

### `table` 示例

```json
{
  "type": "table",
  "caption": "今日数据",
  "columns": [
    {"key": "city", "label": "城市"},
    {"key": "temperature", "label": "温度", "align": "right"}
  ],
  "rows": [
    {"city": "{{city}}", "temperature": "{{temperature}}°"}
  ]
}
```

表格为声明式只读展示，不执行插值以外的逻辑。`align` 控制表头和该列单元格对齐，缺省为 `left`；空白 `rows` 会显示宿主空数据提示。

### `form` 示例

```json
{
  "type": "form",
  "title": "更新计数器",
  "description": "提交后将字段值交给 increment 动作处理。",
  "action": "increment",
  "submitLabel": "提交",
  "successMessage": "已更新",
  "payload": {"source": "page-form"},
  "resetOnSuccess": true,
  "fields": [
    {"key": "step", "label": "步长", "type": "number", "default": 1, "min": -1000, "max": 1000, "step": 1, "required": true},
    {
      "key": "mode",
      "label": "模式",
      "type": "select",
      "default": "normal",
      "options": [
        {"value": "normal", "label": "普通"},
        {"value": "fast", "label": "快速"}
      ]
    },
    {"key": "enabled", "label": "启用", "type": "switch", "default": true}
  ]
}
```

`fields` 复用上面的 widget 设置字段 schema（`text`、`textarea`、`number`、`switch`、`select`、`slider`、`color`、`date`），并额外支持 `required: true`。宿主提交时调用 `action`，传入 `{...payload, values}`；`values` 的键与 `fields[].key` 一致（点号按字面键名保留）。如果基础 `payload` 已有 `values`，表单字段值覆盖它。未设置的字段默认值按类型初始化：`switch` 为 `false`、`slider` 为 `min` 或 `0`、`select` 为第一个选项、`color` 为默认强调色，可选 `number` 未填时不进入 `values`。

宿主在提交前校验 `required`、数字范围、选项值、颜色格式、日期格式和文本 `maxLength`；失败信息显示在表单内部，不会调用 action。action 成功时显示 `successMessage`（缺省“提交成功”）和返回结果摘要；`resetOnSuccess: true` 会把控件恢复到初始值。Python 插件仍必须独立校验收到的 payload。

## 8. Python `PluginContext` API

入口收到一个窄接口对象，但“窄接口”不等于沙箱。公开属性：

| 属性 | 含义 |
| --- | --- |
| `plugin_id` | 已校验的插件 ID。 |
| `plugin_path` | 插件安装目录，只应读取包内资源。 |
| `data_path` | 插件持久数据目录。移除插件时删除。 |
| `config_path` | 插件配置目录，`settings.json` 位于此处。移除插件时删除。 |
| `cache_path` | 可重建缓存目录。移除插件时删除。 |
| `api_version` | 宿主插件 API 版本，当前为 `1`；用于插件运行时做兼容判断。 |
| `logger` | 带 `plugin_id` 上下文的标准 Python logger adapter；日志写入宿主内存环形缓冲，可在应用内插件调试面板查看。 |

公开方法：

```python
context.get_setting(key: str, default=None) -> JSONValue
context.list_settings() -> dict[str, JSONValue]
context.set_setting(key: str, value: JSONValue) -> None
context.delete_setting(key: str) -> bool
context.register_action(action_id: str, callback) -> None
context.subscribe_event(event: str, callback) -> None
context.contribute(kind: str, descriptor: dict) -> None
```

设置键最长 160，只能由字母、数字、下划线组成的段以 `.` 分隔，例如 `counter.value`。点号创建嵌套对象。值和默认值必须可 JSON 序列化，不允许非字符串对象键、非有限浮点数或自定义对象；读取返回 JSON 副本。`list_settings()` 返回当前全部设置的 JSON 副本；`delete_setting(key)` 删除指定键并清理空父对象，返回是否实际删除。设置文件使用临时文件、`fsync` 和原子替换写入，并由进程内锁串行访问。

`PluginContext` 在本次运行停止或启动失败后被撤销：`on_stop(context)` 返回后，继续读取/写入设置、注册动作、订阅事件或提交 contribution 都会抛出 `PluginError`，避免卸载后仍有异步回调修改宿主或磁盘状态。插件应确保动作和事件回调能处理上下文已撤销的异常。

动作 ID 最长 80，必须唯一。callback 接收一个已经复制并限制到 64 KiB 的 JSON payload，同步返回最大 256 KiB 的 JSON 值。返回 coroutine、自定义对象、字节串或非有限浮点数会导致调用失败。未启用、未完成启动或未知动作也会失败。宿主动作调用最多等待 30 秒，超时后向调用方返回错误；不要在动作中执行长时间阻塞工作。

`subscribe_event()` 可以订阅宿主事件。事件回调接收受 JSON 限制且最大 64 KiB 的 payload，不允许返回值；同一事件的所有回调并发提交，宿主对每个回调最多等待 5 秒。回调异常或超时不会阻止壁纸或自动化主流程，但会写入错误日志并生成结构化异常报告。插件停用、重载或启动失败时，订阅会自动清理。

当前事件：

| 事件 | 发布时机 | payload |
| --- | --- | --- |
| `wallpaper-changed` | 应用成功设置静态壁纸后发布。单张设置（含后台确认后应用）、高级多显示器/虚拟屏幕设置为每个唯一壁纸路径各发布一次，虚拟桌面切换恢复保存方案时每个唯一路径各发布一次，直接桌面设置和存储迁移重新应用当前壁纸也会发布。仅排队等待确认、设置失败或动态壁纸播放帧不会发布。 | `path`、`filename`、`source: "app"` |
| `automation-finished` | 自动化执行结束（成功、失败或取消）时发布。 | `automation_id`、`name`、`status`、`error`、`trigger` |

事件发布在宿主应用壁纸成功之后执行；单个插件回调异常或超时会被隔离并记录到日志与 `event` 阶段的异常报告，不会撤销壁纸或传播到主流程。插件可以在 `setup` 或 `on_start` 中调用 `subscribe_event()`；订阅接收任意合法事件名，但只有宿主实际发布的事件会触发。

示例：

```python
def setup(context):
    def on_wallpaper_changed(payload):
        context.set_setting("last_wallpaper", {
            "path": payload.get("path", ""),
            "filename": payload.get("filename", ""),
            "source": payload.get("source", ""),
        })

    context.subscribe_event("wallpaper-changed", on_wallpaper_changed)
```

`context.contribute()` 可以在 `setup` 或 `on_start` 动态追加 descriptor，使用与清单相同的校验和权限（包括新增的 `alert`、`table`、`form` 及 button 样式字段）。它不能与同 kind、同 ID 的已有清单 contribution 重复。插件启动末尾会再次检查所有按钮、表单和小组件刷新引用的 action 是否已注册。

## 9. 生命周期与动作完整示例

```python
from typing import Any


class CounterPlugin:
    def on_start(self, context: Any) -> None:
        context.set_setting("lifecycle.starts", context.get_setting("lifecycle.starts", 0) + 1)
        context.logger.info("counter plugin started")

    def on_stop(self, context: Any) -> None:
        context.set_setting("lifecycle.stops", context.get_setting("lifecycle.stops", 0) + 1)


def setup(context: Any) -> CounterPlugin:
    if context.get_setting("counter.value", None) is None:
        context.set_setting("counter.value", 0)

    def increment(payload: Any) -> dict[str, int]:
        request = payload if isinstance(payload, dict) else {}
        step = request.get("step", 1)
        if type(step) is not int:
            raise ValueError("step must be an integer")
        value = context.get_setting("counter.value", 0) + step
        context.set_setting("counter.value", value)
        return {"count": value}

    context.register_action("increment", increment)
    return CounterPlugin()
```

模块执行、`setup` 或 `on_start` 任一阶段抛出异常都会撤销本次运行时对象、动作和 contribution，并把插件状态标记为错误，同时记录异常时间、阶段、异常类型、消息和堆栈到异常报告。`on_stop` 异常会被记录，并在清理运行时引用后向管理操作报告错误。生命周期 hook 应可重复执行，不要只依赖模块全局变量；重载会创建新的模块名和对象。

## 10. 样式、主题与启动行为

推荐规则：

- 插件 UI 优先使用 `alert`、`table`、`form`、`button` 等声明式 block；表单通过 action 与 Python 交互，而不是把逻辑写进前端。
- 插件 UI 样式优先使用 `scope: "plugin"`，选择器只针对插件自己声明的类。
- 只有确有跨页面需求时才声明 `ui.global_style` 和 `scope: "global"`；不要覆盖 `body`、通配符或宿主组件内部类。
- CSS 可以发起外部资源请求，且不经过 Python 权限系统；审查插件时必须同时审查 CSS。
- 自定义变量使用 `--<plugin-id>-...` 风格前缀，并为变量缺失准备 CSS fallback。
- 不要依赖 contribution 额外字段自动产生 DOM class 或位置；先确认目标宿主版本的渲染行为。

“开机启动”不是单独的 manifest hook。插件被用户启用后，启用 ID 会持久化；下次应用启动由 `start_enabled()` 载入，并执行正常的 `setup`、`on_start` 流程。插件不得自行写启用状态或绕过用户信任确认。

## 11. 打包

仓库提供确定性打包器；请在已安装项目后端依赖的开发环境中，从仓库根目录运行：

```powershell
python tools/plugin_pack.py examples/plugins/complete-example
python tools/plugin_pack.py examples/plugins/complete-example -o C:\Temp\complete-example.ltp
```

未指定 `-o` 时，输出到当前目录，文件名为 `<id>-<version>.ltp`。工具会：

1. 安全枚举源目录，拒绝符号链接、特殊文件、不支持类型、路径冲突和超限文件。
2. 将仓库根目录加入 `sys.path`，调用 `backend.plugins.validation.validate_manifest` 校验源清单及资源引用。
3. 按路径排序写入 Deflate ZIP，所有条目使用固定时间 `1980-01-01 00:00:00` 和规范化只读非执行权限 `0644`。
4. 再调用 `read_package` 校验最终字节，使用同目录临时文件和 `os.replace` 原子写入目标。
5. 输出插件 ID、版本、包 SHA-256 和绝对输出路径。

同一 Python/zlib 实现、相同源文件字节应生成相同包。不要把生成的 `.ltp` 提交到示例源目录；发布物应由 CI 或发布流程单独保存。

## 12. 调试与版本升级

- 先运行打包器；清单、图片签名、权限、action 引用中的大部分错误会在打包或启用阶段给出明确消息。
- 查看 `backend.plugins` 日志和插件 `context.logger` 输出；应用内插件卡片的「调试」面板可查看内存日志、异常报告、设置与存储统计。管理结果中的 `state`、`status`、`error` 用于区分禁用、已启动和错误。事件回调失败会记录在异常报告的 `event` 阶段；设置静态壁纸后可通过订阅 `wallpaper-changed` 并在日志或设置快照中验证事件载荷。
- contribution 只有在插件成功启动后才出现在运行时快照中。安装成功不代表 Python 入口已经执行。
- 修改 Python 或清单后重新打包，禁用旧版本，再通过「本地更新」或重新安装并启用新版本。不要直接编辑用户安装目录。
- 每次发布提升 `version`。正式版本高于带后缀版本；当前比较器按数字 release 段比较，再对完整后缀做字符串比较，不是完整 SemVer 优先级实现。
- `package_hash` 是 `.ltp` 原始字节的 SHA-256，可用于人工核对下载与安装结果，但它不是数字签名，也不能证明作者身份。
- 插件不能声明或自动安装第三方依赖。若代码依赖宿主环境中偶然存在的包，会导致不可移植；优先使用标准库并把实现保持在允许的 `.py` 文件内。
- 包不接受 JavaScript、CSS 文件或 HTML 文件。UI 与 CSS 必须写在 manifest descriptor 中；更新后需要完整重载，不存在热 JS。
- 插件异常报告按阶段记录：`discovery`、`startup`、`enable`、`disable`、`reload`、`remove`、`action`、`event`。报告不包含 action payload 或设置值，但堆栈文本可能包含代码行与本地路径，分享前请自行检查。

## 13. 安全最佳实践

- 只安装和启用用户明确信任、能够审计来源的插件。当前安装确认发生在选择文件前；安装后管理页展示 ID、作者、版本、权限和哈希，并在首次运行确认中展示完整 SHA-256 与醒目的进程内代码警告。安装动作本身不会执行插件代码。
- 发布源码并让 `.ltp` 可由确定性打包命令复现；通过独立安全渠道公布 SHA-256。
- Python 代码采用最小权限思路，只使用 `plugin_path`、`data_path`、`config_path`、`cache_path`，不要读取应用私有配置或其他插件目录。
- 不记录令牌、Cookie、文件内容和个人数据。日志中不要写入 action payload，除非已经做敏感字段清理。
- 网络请求使用 HTTPS、超时和响应大小限制；不要下载后执行代码，不要使用 `eval`、`exec`、`pickle` 或不安全反序列化。
- 对 action payload 做类型、范围和长度校验；action 结果只返回必要的 JSON 数据。
- 写持久文件时使用临时文件和原子替换；缓存损坏必须可恢复。
- `setup`、`on_start`、`on_stop` 保持幂等，正确释放线程、定时器、文件句柄和网络连接。
- 全局 CSS 保持最小范围，避免远程 `url()`、`@import`、高层级 `z-index` 和覆盖宿主交互元素。
- 升级前备份重要插件数据。删除插件会删除其数据、配置和缓存，无法由管理器恢复。

## 14. 应用内插件管理与开发工具

设置 → 插件提供完整管理界面：

- **列表与筛选**：显示总数、已启用、已停用、异常和可用更新数量；支持按名称、简介、描述、ID、作者、许可协议、标签和权限中文名搜索，并按状态筛选，异常插件排在最前。
- **卡片摘要**：展示结构化元数据名称、简介、作者、版本、状态、更新提示，以及主要运行时字段；每张卡片提供「详情」「调试」「复制诊断」「重新加载」「本地更新」「移除」等操作。
- **插件详情页**：点击卡片「详情」进入 `#/plugin-info/<插件 ID>`（应用内核心路由 `/plugin-info/:pluginId`，与插件自己的 `/plugins/...` 页面命名空间隔离）。详情页只读展示：
  - 头部：图标（`metadata.icon`，未启用时仍可读取包内元数据图片）、名称、摘要、状态、版本、清单格式版本、许可协议和标签；
  - 插件介绍：Markdown 描述（安全渲染，禁用原始 HTML）和最多 6 张包内截图；
  - **开发者隐私使用声明**：四项数据/网络/共享布尔声明、本地数据用途与位置、网络目的地及用途、第三方共享方、隐私政策链接、声明更新日期；`schema_version: 1` 旧插件会显示未声明警告；任何声明旁都会提示“由开发者提供、宿主未验证”；
  - 版本更新说明（`release_notes`）和开发者/项目链接（作者主页、邮箱复制、主页、源码仓库、问题反馈）；
  - 技术信息：插件 ID、入口模块、包 SHA-256、安装/更新时间、体积、来源、许可协议；
  - 权限与能力：界面权限与高风险提示、声明的扩展点数量（包括插件公告提供器）、插件页面快捷打开（仅插件成功启动后可用）、已注册动作列表。
- **公告中心**：资源商店页展示当前有效的资源仓库公告与插件公告，Layout 顶部显示全局公告条；`priority: high` 会自动打开公告弹窗。公告正文使用安全 Markdown 渲染，支持操作链接、来源标记、7 天内不再提醒与永久不再提醒；详情见 [`ANNOUNCEMENTS.md`](ANNOUNCEMENTS.md)。
- **生命周期管理**：启用前展示权限并确认运行信任；停用、重新加载、本地更新、商店更新与移除均要求插件处于允许的状态；移除前明确提示会删除数据、配置和缓存。
- **更新与权限变化**：本地更新只接受同一插件 ID 的新版 `.ltp`，保留磁盘数据；更新结果返回版本前后变化与新增/移除权限，界面会提示新增权限。资源商店「检查更新」会匹配商店中同 ID 插件，仅对更高版本显示可用更新。
- **安装信任确认**：本地安装与资源商店安装插件都会先显示进程内 Python 代码警告；未确认前不会下载或安装。

每张插件卡片的「调试」按钮打开诊断面板，包含四个页签：

1. **概览**：状态、版本、安装/更新时间、最近异常时间、权限、包哈希及最近 20 条结构化异常报告；每条报告可展开查看堆栈并复制。
2. **日志**：查看最近 150 条插件内存日志（缓冲上限 200 条），支持刷新与清除。`context.logger.*` 输出、宿主生命周期记录、事件错误都在这里。
3. **配置与数据**：显示 `data_path`、`config_path`、`cache_path` 三个目录的文件数与字节数（单目录最多扫描 5000 项），只读展示 `settings.json` 内容；损坏的设置文件会显示解析错误。
4. **动作调试**：列出已启动插件注册的动作，可用自定义 JSON payload 手动调用 action（「询问」插件状态），显示返回值或错误；调用结果和异常会同步进入日志与异常报告。

这些能力对应的宿主 RPC（仅本地回环并用会话令牌鉴权）包括 `list_plugins`、`install_plugin_package`、`update_plugin_package`、`check_plugin_updates`、`set_plugin_enabled`、`reload_plugin`、`remove_plugin`、`invoke_plugin_action`、`get_plugin_logs`、`clear_plugin_logs` 和 `get_plugin_debug_snapshot`。管理结果统一包含插件快照字段（`id`、`enabled`、`state`、`status`、`error`、`manifest`、`contributions`、`package_hash`、`source`、`installed_at`、`updated_at`、`installed_size_bytes`、`last_error_at`、`actions`）；`list_plugins` 额外返回 `summary`，安装/更新结果额外返回 `change`、`previous_version` 与 `permission_changes`。
