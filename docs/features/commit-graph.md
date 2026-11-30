# 提交历史与车道算法

## 后端：`src-tauri/src/git/graph.rs`

入口：

```rust
pub fn commit_graph(
    path: &str,
    limit: usize,
    offset: usize,
    rev: Option<&str>,
) -> AppResult<Vec<CommitNode>>
```

- `limit` 默认 200，硬上限 1000（越小越安全，因为要 `take(offset + limit)`）。
- `rev` 为空/null → 从 HEAD 走；传入 `refs/remotes/origin/main` 或 `refs/tags/v0.1.0` 时先 `revparse_single().peel_to_commit()`，失败报 `INVALID_REF`。
- 空仓库 / unborn HEAD 返回空数组，不报错。
- 排序：`Sort::TOPOLOGICAL | Sort::TIME`。

### 活动车道模型

```rust
struct Lane {
    target: Oid,   // 这条车道正在等待出现的提交
    color: usize,  // 线程颜色（调色板下标）
}
```

`lanes: Vec<Option<Lane>>`，`None` 表示该列空闲、可被复用。
每处理一个提交 `build_row()` 做四件事：

1. **找汇入车道**：所有 `target == 当前 oid` 的车道构成 `incoming`。下标最小的那条作为节点车道 `node_lane`；若没有任何车道等待它（只有一级 HEAD 的起点），新建一条车道并 `push`。
2. **无关车道贯穿**：`index != node_lane && target != oid` 的车道输出 `(i, i)` 的竖线。
3. **其余汇入车道**：除 `node_lane` 外的 `incoming` 输出 `(i, node_lane)` 的合并线，然后**立即置空释放**。
4. **父提交接续**：
   - 根提交：`lanes[node_lane] = None`，线程结束，不画贯穿线。
   - 第一个父提交：原地继承 `node_lane`，颜色不变，输出 `(node_lane, node_lane)` 的贯穿线。
   - 其余父提交（合并提交）：如果已有车道在等这个父提交，直接连过去（`(node_lane, existing)`）；否则取一个新颜色，**优先复用第一个空列**，没有空列才 `push`，输出 `(node_lane, new)`。

### 颜色规则

`pick_color()`：从游标开始找当前**未被任何活动车道占用**的调色板下标，保证并排的线不同色；游标前移，让换列时颜色有变化。活动线程数超过 8 时允许撞色（继续轮转）。

关键点：**颜色绑定线程，不绑定列**。列被复用时换新色，旧线程的颜色随线程一起结束。这样同一根线不会中途变色，也不会因为列复用导致两条不同线程同色相邻。

调色板 `LANE_PALETTE` 与前端 `src/themes/sereneTheme.ts` 的 `lanePalette` **必须完全同序**：

```
#5B8C7E #5C87A8 #9A7BA8 #C08552 #B2665E #6E9B62 #B08CA0 #4F9A9A
```

### refs 编码

`collect_refs()` 扫：
- `refs/heads/*` → `branch:<name>`
- `refs/tags/*` → `tag:<name>`（先 `peel_to_commit`，打不到提交的标签忽略）
- `refs/remotes/*` → `remote:origin/<name>`，跳过 `/HEAD`

按 `(kind, label)` 排序去重。前端 `src/lib/gitRefs.ts` 解析，`CommitRow` 只显示前 3 个，其余折叠成 `+N`。

### 分页

`offset` 分页的代价是每次都要**从 HEAD 重放车道状态**，只把 `index >= offset` 的行返回。这样同一提交在任何一页里的 `laneIndex` 都一致——前端虚拟滚动翻页依赖这一点。
超过 1000 条时不再往后翻（`MAX_LIMIT`），这是有意的简化。

### 测试

`graph.rs` 内的 `mod tests`（用 `testkit` 建真实临时仓库，固定 author/committer 时间）：

- `linear_history_keeps_one_lane`
- `merge_allocates_right_lane_and_reclaims_it`
- `octopus_merge_uses_distinct_lanes_and_colors`
- `pagination_matches_a_single_window`
- `refs_are_attached_to_their_commits`
- `unborn_head_returns_empty_graph`
- `explicit_rev_limits_history_to_that_ref`

> 教训：第一个父提交总是留在节点车道，所以「B 的父 A 已在车道 0」时，合并发生在 A 那一行，而不是 B 那一行。写断言时别按直觉。

## 前端：虚拟滚动与绘制

### 数据

`src/hooks/useCommitGraph.ts`：

- `PAGE_SIZE = 200`，`LOAD_MORE_THRESHOLD = 12`。
- 返回 `{ commits, loading, hasMore, error, loadMore }`。
- `loadMore()` 以 `commits.length` 作为 `offset` 追加。
- 有一个 `generation` ref：切换工作区/引用后，旧的响应直接丢弃。
- `revision`（来自 `useWorkspaceStore`）变化时重新加载首屏，用于提交/丢弃/撤销后刷新历史。

参数顺序：`useCommitGraph(worktreePath, revision = 0, rev?)`。`rev` 变化也会触发重载。

### 列表

`CommitGraph.tsx` 用 `useVirtualizer`：

```ts
useVirtualizer({
  count: commits.length,
  getScrollElement: () => scrollRef.current,
  estimateSize: () => rowHeight, // 40
  overscan: 12,
});
```

- 行高固定 40px，所以按索引算位置即可，不需要测量。
- 每行绝对定位，用 `translateY(start)` 摆放。
- 切换工作区时 `scrollToOffset(0)`，并重置历史详情。
- 滚动到倒数第 12 行触发 `loadMore()`。
- 滚动超过 500px 时显示右下角「回到顶部」浮动按钮（`graph-back-top`）；详情浮层打开时按钮上移到浮层上方。

### 单行 SVG

`CommitRow.tsx` 比例尺：`laneWidth = 16`、`rowHeight = 40`、`nodeCenterY = 20`、`nodeRadius = 4.5`。
车道 x 坐标：`laneIndex * 16 + 8`（第一条线距行首 8px）。

连线用二次贝塞尔：

| 情况 | 路径 |
| --- | --- |
| 同列贯穿 `from == to` | `M x (isFirst ? 20 : 0) L x 40` |
| 汇入节点 `toLane == nodeLane` | `M fx 0 C fx 10, tx 10, tx 20` |
| 从节点分出 `fromLane == nodeLane` | `M fx 20 C fx 30, tx 30, tx 40` |
| 跨列整段 | `M fx 0 C fx 20, tx 20, tx 40` |

根提交没有贯穿线时补一段 `M nodeX 0 L nodeX 20`，让节点和上边缘连起来。

节点：`<circle r=4.5 fill=laneColor stroke=#FFFFFF strokeWidth=1.5>`。

### 详情浮层

- 选中提交后，详情以**绝对定位浮层**盖在列表底部（`.commit-detail-overlay`），默认高度 `detailRatio`（0.7）。
- `.commit-graph` 必须是 `position: relative`，否则浮层会锚到窗口、横跨侧栏（这是踩过的 bug）。
- 顶部 8px 拖拽条：`pointerdown` 开始，`pointermove` 用 `(rect.bottom - clientY) / rect.height` 算比例，`pointerup` 调 `persistDetail()` 写入 `settings.json`。拖动时给 `body` 加 `detail-resizing` 换光标。
- 切到「文件状态」tab 时 `CommitGraph` 卸载，浮层自然消失。

### 边界状态

| 情况 | 表现 |
| --- | --- |
| 加载首屏 | 列表区居中 Spin |
| 无提交（空仓库） | 空态文案 `graph.emptyCommit` |
| 加载失败 | 错误信息 + 重试按钮 |
| 已加载全部 | 页脚「已加载全部 N 个提交」 |
| 还有更多 | 页脚「已加载 N 个提交，滚动继续加载」 |

## 联动点

改 `CommitNode` 字段要同步**四处**：`models.rs`、`api/types.ts`、`graph.rs::build_row`、`CommitRow`/`CommitDetail` 的渲染。
改调色板要同步两处：`graph.rs::LANE_PALETTE` 与 `sereneTheme.ts::lanePalette`，否则节点与连线会不同色。
改 `rev` 语义要同步：`RightPane` 的 ref 计算、`useCommitGraph` 参数、`ipc-contract.md`。
改详情高度：`useLayoutStore`、`settings.rs` 的 clamp、`CommitGraph` 的拖拽计算。
