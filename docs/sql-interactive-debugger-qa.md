# SQL 交互式调试工作台

## 操作与设计约定

- 「运行」和 Ctrl/Cmd+Enter 使用选区，或使用光标所在的完整语句。更多执行选项中的「执行全文」和 Ctrl/Cmd+Shift+Enter 使用整个脚本。编辑器左侧的按钮可直接运行对应语句或检查对应 CTE。新用户默认字号为 10px，已保存的字号继续生效。
- 「下一步」按脚本顺序查找未完成的阶段。对同一条 WITH 语句，按 CTE 定义及其逻辑依赖生成独立检查查询。涉及显式写操作的阶段需通过「运行」执行。DuckDB 的物理计划仍在「执行计划」中查看。
- 「执行阶段」显示源代码行、状态及缓存结果。「实际执行的 SQL」可展开核对所用查询。编辑 SQL、修改数据或变更数据库上下文后，可能失效的结果保留标记。同一份脚本中，显式完成的写入阶段仍保留执行记录，便于继续下一阶段。阶段缓存位于当前应用会话中。
- 「停止」请求取消当前调试任务。若 DuckDB WASM 正在执行无法立即中断的操作，界面保持「正在停止」，后续语句不会启动。
- CTE 检查通过现有语句解析器定位定义和上游依赖，在 DuckDB 连接队列内再次校验查询，只允许已确认的物理表与允许使用的内置函数。递归、相关或嵌套查询，以及无法确认来源或只读性的语句无法独立检查。表函数使用列别名列表时，独立检查需显式写出 `AS`，例如 `FROM range(4) AS r(i)`。
- 失败阶段显示 DuckDB 原始错误及对应代码范围。AI 诊断请求包含阶段 SQL、原始错误和数据库结构。设置页与 AI 请求共享当前页面内存中的密钥。修复建议在新标签页打开供审阅，查询是否成功由用户手动执行后的 DuckDB 结果确认。

## 首轮本地验收记录

基线为 `origin/main` 的 `820cef0e0948c4c739e6646c7840558447f97bde`。浏览器使用本地生产构建、隔离的 Chromium 配置及真实 DuckDB WASM。

| 验证项 | 结果 |
| --- | --- |
| `pnpm typecheck` | 通过 |
| `pnpm build` | 通过，构建报告大资源包提示 |
| SQL 调试相关回归 | 6 个文件，60 项通过 |
| `pnpm test:run` 最终代码四分片汇总 | 317 个文件，2,792 项通过，2 项失败 |
| SQL 范围 | 验证默认 10px、键盘选区执行、光标执行、行侧运行、全文执行。注释、字符串内的分号及嵌套函数未造成误拆分 |
| CTE 与缓存 | 通过真实表验证聚合结果为 5。生成的查询仅含必要上游，拒绝含序列操作的 CTE，源文档保持原样。「下一步」继续检查，切换已完成阶段可查看缓存结果 |
| 错误与恢复 | 保留 DuckDB 原始错误，失败语句高亮。错误后语句跳过，仍可查看先前的成功结果。编辑后出现失效标记。错误阶段的 AI 分析面板可打开 |
| 停止 | 在耗时查询期间观察到「正在停止」，后续写操作标记为跳过。再次查询验证表仍有 3 行 |
| 隔离与失效 | 验证不同查询标签页和附加的内存数据库分别返回各自的结果。另一标签页执行 WITH … INSERT 后，原标签页缓存被标记为可能失效 |
| 读写脚本 | 验证「下一步」提示显式执行 INSERT。手动运行后，「下一步」直接进入 SELECT，两个已完成的写入阶段仍可选择 |
| 性能工具 | EXPLAIN 可查看聚合算子拓扑，EXPLAIN ANALYZE 可查看 DuckDB 返回的 `analyzed_plan` |
| OPFS | 通过数据库管理创建持久化库，全文写入后重新加载页面，使用 CTE 检查读回真实值 408 |
| 数据流和窄屏 | CTE 独立检查返回结果，流程图节点仍对应原脚本。900px 宽的浏览器中，阶段选择器仍可见，可用键盘触发 CTE 检查 |

两项失败已在独立的远程基线工作树复现。分别是 `components/AiChatModal.test.tsx` 的 Markdown 响应测试，以及 `services/skillExecutor.test.ts` 的 AI 回退超时。外部 AI 提供商的实际响应、屏幕阅读器和触屏未在本轮浏览器中验证。

首轮通过单独的基线工作树复跑和真实浏览器提供验收证据。当时在已安装的 Skill 中未找到适用的独立评估和修复流程。

## AI 修复复测

从项目历史验收记录找到了 [loop-engineering-meta](https://github.com/lovemoganna/Org-Skills/blob/main/skills/loop-engineering-meta/SKILL.md)，本轮读取的远程 blob 为 `421cc91c587380635fd23cff3cf25f74376cc94e`。按其编码流程保留失败证据、定位原因、局部修复并重新验证。

| 复测发现 | 修复与验证方法 |
| --- | --- |
| 两项 AI 单元测试隐式等待 DuckDB WASM 初始化 | 聊天用例模拟结构上下文，保留 Markdown 与 SQL 行为断言。Skill 用例模拟查询边界并断言对生成 SQL 发出 `EXPLAIN` |
| AI 原先只收到行列摘要，诊断遗漏原始错误 | 将 DuckDB 错误作为结构化提示的一部分，覆盖保持意图的最小修复 |
| 光标位于本行分号之后时误选下一条 SQL | 同行分号和尾随空白仍归当前语句，光标抵达下一条语句起点后切换。覆盖分号后一行、同一行两条语句和注释 |
| AI 请求仍读取已被迁移的旧密钥字段 | 统一使用设置页的会话配置。保留 `live-ai-before-shared-config.log`，并从真实设置页重新验证请求 |
| 建议打开后提前标记已验证 | 移除提前标记，按钮显示「在新标签页审阅」，成功状态来自实际手动执行 |

Chromium 连接真实 Gemini `gemini-3.5-flash-lite`。测试仅发送新建的合成表结构、出错 SQL 和原始错误。模型将 `qtyy` 改为 `qty`，保留 `SUM`、`WHERE paid` 和 `paid_total` 输出。新标签页未出现执行记录，手动运行后 DuckDB 返回 18，回到旧标签页时原始 SQL 和失败记录仍在。密钥由 Node 进程注入测试请求，浏览器设置页使用占位值，同时断言浏览器持久化存储中没有密钥。

本轮 44 项相关测试通过，日志为 `ai-verified-targeted.log`。首次全量复测为 2,793 项通过、2 项超时，原先的两个 AI 失败用例均通过。超时涉及指标 SQL 模板和从首页恢复查询，两份测试文件单独复跑的 32 项全部通过，记录见 `verified-timeout-replay.log`。全量分片、类型和构建证据分别见 `verified-full-*.log`、`typecheck-final-verified.log` 和 `build-final-verified.log`。浏览器证据为 `browser-final-regression.log`、`browser-final-dataflow.log`、`browser-live-ai.log`、`10-live-ai-diagnosis.png` 和 `11-live-ai-rerun.png`。

第四分片在单独重跑时通过全部 956 项，记录见 `verified-full-4-replay.log`。合并四个通过的分片，最终代码覆盖 317 个测试文件、2,795 项通过。首轮超时保留在 `verified-full-4.log`。

这一轮在已安装的 Skill 中未找到 `skill-quality-eval` 入口。触屏和屏幕阅读器仍未实测。

## 隔离质检与修复回归

独立评估按 [skill-quality-eval](https://github.com/lovemoganna/Org-Skills/blob/feat/skill-quality-eval/skills/skill-quality-eval/SKILL.md) 执行，说明文件固定为 blob `98ff8254d0b6f0ab0da655df9e72dd2019bc81d2`。隔离工作树基于相同远程提交，仅包含 SQL 调试及相关 AI 改动。隔离测试使用同一安装依赖树。需要真实基准库的测试单独复制现有基准文件，校验 SHA-256 为 `a16db823884ef4c8a6056214c624eaf12fc12a454e31a93f2ab180b5948cc887`。

| 质检发现 | 修复及验收标准 |
| --- | --- |
| 已更改数据时，重新检查旧 CTE 可能命中缓存 | 对本次请求的 CTE 核对数据版本和回滚状态。另一标签页写入后，点击旧 CTE 要返回更新值 |
| 后续未写完的语句阻断前方完整语句 | 仅恢复可确认已结束的语句。该语句能单独运行，全文执行失败时根据结构解析位置高亮错误 |
| 多语句编辑器中的执行计划会被全文刷新覆盖 | 计划和刷新都使用返回结果对应的实际 SQL。剖析和「下一步」仅执行通过只读检查的单条语句 |
| 切换阶段可能仍显示上次结果，AI 也可能拿到与阶段不匹配的行 | 选择阶段时退出历史结果视图，AI 诊断只使用对应阶段的 SQL 和结果 |
| 脚本在运行中改变数据库范围 | `USE` 或改变 Schema 的语句单独执行，避免同一次运行的结果跨范围归属 |

独立评审者使用真实 Chromium 复验了四条路径。数据写入后重新检查 CTE 得到新值，未闭合的括号只影响所在语句，局部执行计划在自动刷新及手动刷新后都保留聚合算子，从上次成功结果切换到指定阶段后结果表随之更新。另通过代码复核了「下一步」只读校验、SQL `USE` 限制和 AI 诊断上下文。

隔离工作树的 `pnpm typecheck`、`pnpm build` 通过。本地 63 项专项测试通过。隔离生产构建的 Chromium 主流程和真实 Gemini 修复复测均通过。截图在 `output/playwright/sql-debugger/isolated-browser/`，日志为 `isolated-browser-final-replay.log` 和 `isolated-live-ai-final.log`。

隔离全量测试扣除缺少文件的用例后，剩余 9 项失败，逐项在未改动的远程基线复现。涉及数据流 3 项、仪表盘 3 项、本体工作区 3 项。补齐本地基准文件后，依赖它们的 4 个文件共 34 项独立通过。项目的本地工作树含有这些模块的其他改动，隔离候选只包含 SQL 调试相关文件。原始候选分片日志为 `isolated-verified-full-*.log`，原始基线复跑见 `isolated-upstream-controls*.log`，基准文件复跑见 `isolated-fixture-final-review.log`。

保留其他本地改动的原工作树，最终四分片共 317 个文件、2,798 项通过，日志为 `audit-local-full-*.log`。独立质检和专项运行通过，远程发布仍取决于如何处理隔离范围内的 9 项基线失败。

## 复现与证据

运行 `pnpm build`，然后启动 `pnpm exec vite preview --host 127.0.0.1 --port 5197`。预览启动后，执行 `node scripts/test-sql-debugger-browser.mjs`。可通过环境变量 `SQL_DEBUGGER_BASE_URL` 和 `SQL_DEBUGGER_OUTPUT` 指定预览地址与截图目录。

实时 AI 路径使用 `node scripts/test-sql-debugger-ai-browser.mjs`。该脚本读取环境变量 `GEMINI_API_KEY`，可通过 `SQL_DEBUGGER_GEMINI_MODEL` 指定测试模型。

本地产物目录为 `output/playwright/sql-debugger/`。其中 `full-release-1.log` 至 `full-release-4.log` 记录全量分片结果，`base-failures.log` 记录基线复现，`browser-regression.log` 记录浏览器断言。截图 `02-statement-results.png` 至 `07-opfs-reload.png` 对应阶段切换、CTE 结果、原始错误、数据库隔离、性能剖析和 OPFS 重载。补验脚本 `flow-probe.mjs` 记录流程图和 900px 布局，产物为 `browser-dataflow.log`、`08-dataflow.png` 和 `09-narrow.png`。

## 发布后 OPFS 重载回归

原流程在刷新后从首页进入「新建查询」。如果 OPFS 中的 SQL 草稿仍在读取，编辑器会先显示旧标签。此时输入可能写入旧标签，随后打开的新标签无法显示该 CTE 的结果。

工作台现在等草稿和待处理的新建查询都准备好后再显示编辑器。读取失败时可以重试，未恢复的空白工作区不会被写回数据库。

浏览器脚本等待原草稿的保存事件后刷新页面，在新标签中检查 CTE 并核对实际返回值 `408`。再切回恢复的原标签，核对原 SQL 文本是否完整保留。
