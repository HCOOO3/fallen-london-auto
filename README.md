# Fallen London 自动行动器 · 使用说明

> 版本 **v1.2.0** · Tampermonkey 用户脚本 · 脚本文件 `fallen-london-auto.user.js`
> 适配站点：`https://www.fallenlondon.com/`（React 版本，非老 StoryNexus）

> 仓库地址：https://github.com/HCOOO3/fallen-london-auto · 脚本文件 `fallen-london-auto.user.js`

---

## 一、这是什么

一个跑在浏览器里的用户脚本（userscript）。它会在 Fallen London 的 storylet 页面里**自动挑一个可用分支、点 GO、消耗行动、在结果页点 ONWARDS**，然后循环下去，用来把行动（Actions）自动转化成资源。

它**只用 DOM 点击**：不直接调用 `/storylet/choosebranch` 之类的内部接口，所有请求仍由游戏前端自己发出。

---

## 二、它做 / 不做

**做**

- 自动找出当前页所有可点分支（`[data-branch-id]`），剔除锁定 / Fate 锁定 / 半透明的
- 按黑名单或白名单关键词挑选分支
- 点分支内的 **GO** 按钮（`button.button--primary`）——这是真正触发行动的元素
- 结果页自动点 **ONWARDS / 继续 / 前进**（自动排除 `Try again / 再试`）
- 两次点击之间插入 2–4.5 秒随机延迟，降低机械感
- 行动数低于阈值自动停手，等自然恢复
- 连续失败 5 次自动暂停（熔断）
- 检测到弹窗（`.modal`）自动暂停，不硬点

**不做**

- 不会自动跳转到别的 storylet / 地点（只处理**当前这一页**；没分支就等）
- 不点 Fate 分支、不花 Fate（默认跳过锁定项）
- 不读也不改账号数据，不碰存档
- 不直连服务器接口，不模拟登录

---

## 三、安装与更新

### 首次安装

1. 浏览器装 **Tampermonkey**（脚本管理器）
2. 打开 `fallen-london-auto.user.js`（拖进浏览器，或用 Tampermonkey 的「实用工具 → 导入」）
3. Tampermonkey 弹出安装页 → 点 **安装 / 更新**

> GitHub 直链（点开即弹 Tampermonkey 安装页）：
> `https://raw.githubusercontent.com/HCOOO3/fallen-london-auto/main/fallen-london-auto.user.js`
4. 打开 `https://www.fallenlondon.com/`，右下角出现深色面板即成功

### 更新到新版本

1. 用浏览器打开脚本文件的 URL（本地可直接打开文件也行，Tampermonkey 会接管）
2. Tampermonkey 弹出 **「更新用户脚本」** 页 → 点 **更新**
3. 回到游戏页按 **F5** 重载
4. 看面板标题是否变成新版本号（v1.2.0），或控制台执行 `flAuto.dump().version` 确认

> 装完一定要**刷新页面**，否则页面里跑的还是旧脚本。排查"改了没生效"时，第一件事就是看面板标题上的版本号。

---

## 四、界面

- 位置：页面**右下角**，宽 320px，深色，可拖动/最小化
- 主体：
  - 顶部：标题 + 版本号 + `⏸/▶` 开始/暂停按钮
  - `次数`：本次已执行次数
  - 状态行：当前在做什么（如 `执行: 故事名 / 分支名`、`行动 0/20 < 1，等待恢复`）
  - 日志区：最近动作记录，带时间戳
- 热键：**`Alt + Shift + F`** —— 全局开始 / 暂停（不用切回面板）

---

## 五、参数说明

| 面板控件 | 配置键 | 默认值 | 说明 |
|---|---|---|---|
| （`▶` 按钮） | `enabled` | `false` | 是否运行。点开始即置 true，暂停置 false |
| 延迟 ms | `minDelay` / `maxDelay` | `1500` / `4000` | 两次点击的间隔区间，实际取区间内随机值 |
| 停在行动 | `stopAtActions` | `1` | 行动数 **低于** 该值就停下来等恢复。设 1 = 至少留 1 点不动 |
| 上限次 | `maxRuns` | `0` | 本次最多执行多少次；`0` = 不限 |
| 规则 | `mode` | `blacklist` | `黑名单（跳过）`= 命中关键词的分支**跳过**；`白名单（只点）`= **只点**命中关键词的分支 |
| 关键词 | `list` | `[]` | 每行一个，**同时匹配故事标题和分支标题**（不区分大小写） |
| 演练 | `dryRun` | `false` | 打开后只写日志、**不真的点击**。调试第一站 |
| 跳过锁定 | `skipLocked` | `true` | 跳过 `.media--locked` / `.media--fate-locked` / `.media--semi-transparent` 的分支 |
| 保存设置 | — | — | 写进 `localStorage`，下次自动加载 |
| （无 UI） | `handleOnwards` | `true` | 结果页自动点 ONWARDS。关掉则每轮停一次 |
| （无 UI） | `maxErrors` | `5` | 连续多少次"点了没反应"后自动暂停 |
| （无 UI） | `pollWhenIdle` | `20000` | 没分支 / 等行动时的轮询间隔（毫秒） |

配置存储键：`fl_auto_cfg_v1`

**关键词示例**

- 想跳过某个刷不动的分支：规则=黑名单，关键词填 `Accept a Volume of Collated Research`
- 只想刷某一条：规则=白名单，关键词填 `Suggest that thought shapes language`
- 关键词是**子串匹配**，填短一点更稳（如 `Pertinent Point`）

---

## 六、推荐上手流程

1. **先演练**：勾上「演练」→ 点开始 → 看日志里的 `[演练] 会点: 故事 / 分支` 是否符合预期
2. **小批量试水**：关演练，`上限次` 设 `10`，跑完会自动停（状态显示 `已达上限 10 次，自动暂停`）
3. **确认行动真的在减少**（33 → 32 → 31…），且结果页 ONWARDS 能自动翻页
4. **放开**：`上限次` 改 `0`，`停在行动` 设 1~3 留点余量，开始挂机

行动不足时脚本会显示 `行动 N/20 < 1，等待恢复` 并每 20 秒轮询，行动一恢复就自动继续——不需要重新点开始。

---

## 七、工作原理（排查时看这里）

**点哪个元素**

- 分支容器：`div.media.branch.media--branch[data-branch-id="..."]`
- 真正的触发按钮：分支内的 `button.button--primary`（文字 **GO**）
- v1.2.0 的 `branchActionEl(el)` 会优先抓这个按钮，抓不到才退回点容器

> 历史坑：早期版本点的是分支容器 / 图标卡片 `.storylet__card`，它们虽然挂了 click 监听，但**点击不会消耗行动**，表现为"点了没反应 → 连续 5 次失败 → 自动停"。看到 `errors` 快速增长而 `runs` 一直是 0，就是这个问题的特征。

**翻页**

- 结果页出口：`.buttons--storylet-exit-options` 里的按钮，文案 `ONWARDS`
- 匹配 `/onwards|continue|go\s*on|继续|前进|下一步|往下/i`，并排除 `/try\s*again|retry|再试|重试/`

**判断"点成功了没"**

- 点击后记录页面签名 `waitForChange(sig, 15000)`：15 秒内 DOM 未变化即计一次 error

**自动停的几种情况**

- 行动低于 `stopAtActions`
- 达到 `maxRuns`
- 连续错误达到 `maxErrors`
- 检测到可见弹窗
- 当前页没有可点分支（只等待，不算错误）

---

## 八、调试接口（F12 控制台）

```js
flAuto.dump()                 // 完整快照：版本、URL、行动数、分支列表、标题候选、配置
flAuto.dump().version         // 当前真正在跑的版本号（排缓存神器）
flAuto.state                  // { runs, errors, lastStatus, busy, startedAt }
flAuto.cfg                    // 当前配置（只读 getter）
flAuto.start()                // 开始
flAuto.stop()                 // 停止
flAuto.toggle()               // 切换
flAuto.log('...')             // 往面板日志里写一行
```

改配置（`cfg` 是只读 getter，要整体写回存储）：

```js
const c = flAuto.cfg;
c.maxRuns = 10; c.minDelay = 2000; c.maxDelay = 4500;
localStorage.setItem('fl_auto_cfg_v1', JSON.stringify(c));
```

`dump()` 关键字段：

| 字段 | 含义 |
|---|---|
| `actions` | `{current, max, raw}`，从 `section.player-actions` 解析 |
| `branches[]` | `{id, storylet, branch}`，只列**可点**的分支 |
| `branchCount` | 页面上 `[data-branch-id]` 总数（含锁定的） |
| `onwards` | 当前页找到的出口按钮文案，没有则 `null` |
| `titleCandidates` | 用来推断故事标题的候选标题节点（排查标题错位用） |
| `signature` | 页面状态签名，用于判断点击是否生效 |

---

## 九、常见问题

**面板显示的不是新版本号**
Tampermonkey 里还是旧脚本，或页面没刷新。去 Tampermonkey 管理面板确认版本 → 更新 → 回游戏页 F5。

**开始后 `runs` 一直是 0，`errors` 一直涨**
点在无效元素上（历史问题）。确认脚本是 v1.2.0+；用 `dump()` 看分支结构，手动点分支里的 **GO** 看行动是否减少。若行动不动，说明页面结构又变了，需要更新 `branchActionEl()` 的选择器。

**状态一直是"等待页面就绪（或未登录）"**
当前页不是 storylet（在地点页、仓库、设置页等），或者被登录墙挡住。手动进入一个有分支的故事页即可。

**状态是"当前页没有可点分支，等待中"**
分支全被过滤了：检查关键词黑名单是否写太宽、`跳过锁定` 是否把目标分支也跳了、或者这个故事的选项都需要某个未满足的条件。

**关键词不生效**
你装了翻译插件，界面会在中英文之间切换。脚本按**当时显示的文本**匹配——要么关翻译、要么把中英文关键词都写进去。

**中文面板但日志是英文标题**
正常，`storylet` / `branch` 取自页面标题节点原文，翻译插件不一定翻 DOM 里的标题。

**行动一直是 0/20**
行动每 10 分钟恢复 1 点。脚本在等，不用管；不想等就买行动或等自然恢复。

**弹窗挡住后不动了**
设计如此：检测到 `.modal` 自动暂停，避免误点。处理完弹窗后手动点开始或按 `Alt+Shift+F`。

---

## 十、合规提醒（重要）

Failbetter Games 2024 年的官方自动化政策（https://www.failbettergames.com/news/automation-extension-verification ）大意是：

- **本地运行的 UI 扩展 / 脚本，只操作页面**：允许，不封号
- **由非游戏前端发出的服务器请求**（直接打 API、模拟登录、外部客户端）：违反 ToS，**可能封号**

本脚本的设计刻意留在红线内侧：它只做 `element.click()`，请求仍由游戏自己的前端代码发出。但仍建议：延迟别调太低、别 24 小时不间断、别用于商业化——**风险自担**。

---

## 十一、版本记录

| 版本 | 变化 |
|---|---|
| 1.0.0 | 初版：面板、黑白名单、演练、行动保护、熔断 |
| 1.1.0 | 行动数改读 `section.player-actions`；ONWARDS 多语言匹配；dump 增强 |
| 1.1.1 | 行动数正则支持 `33 of 33` 英文格式 |
| 1.1.2 | 修故事标题错位：`isStoryletHead()` 的 `/\bbranch\b/` 对 `branch__title` 不成立（`_` 属 `\w`），改 `/branch/i` |
| **1.2.0** | **修核心功能：分支里真正要点的元素是 `button.button--primary`（GO），不是容器**；新增 `branchActionEl()` |

---

## 十二、归档清单

**建议保留**

- `fallen-london-auto.user.js` —— 脚本本体（v1.2.0）
- 本说明文档

**可删除（本次调试临时产物）**

- `console-run.ps1`、`ps-ui.ps1`、`dt-read.ps1`、`dt-geo.ps1`、`uia-buttons.ps1`、`focus-console.ps1`、`paste-file.ps1`、`wins.ps1`、`uia1..6.ps1`、`shot.ps1`、`shot.png` —— 用于"经 DevTools 控制台远程驱动页面"的一次性工具，脚本装进 Tampermonkey 后不再需要

脚本本身不依赖这些文件，删掉不影响游戏内运行。
