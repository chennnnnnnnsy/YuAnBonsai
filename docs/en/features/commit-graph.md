# Commit History and the Lane Algorithm

## Backend: `src-tauri/src/git/graph.rs`

Entry point:

```rust
pub fn commit_graph(
    path: &str,
    limit: usize,
    offset: usize,
    rev: Option<&str>,
) -> AppResult<Vec<CommitNode>>
```

- `limit` defaults to 200 with a hard cap of 1000 (smaller is safer, because it does `take(offset + limit)`).
- `rev` empty/null → walk from HEAD; when passed `refs/remotes/origin/main` or `refs/tags/v0.1.0`, it first does `revparse_single().peel_to_commit()`, and reports `INVALID_REF` on failure.
- An empty repository / unborn HEAD returns an empty array, not an error.
- Sort: `Sort::TOPOLOGICAL | Sort::TIME`.

### Active lane model

```rust
struct Lane {
    target: Oid,   // the commit this lane is waiting to see
    color: usize,  // thread color (palette index)
}
```

`lanes: Vec<Option<Lane>>`, where `None` means the column is free and can be reused.
For each commit it processes, `build_row()` does four things:

1. **Find the incoming lanes**: all lanes with `target == current oid` form `incoming`. The one with the smallest index becomes the node lane `node_lane`; if no lane is waiting for it (only the starting point at HEAD), create a new lane and `push` it.
2. **Unrelated lanes pass through**: lanes with `index != node_lane && target != oid` output a vertical line `(i, i)`.
3. **The other incoming lanes**: `incoming` lanes other than `node_lane` output a merge line `(i, node_lane)`, then are **immediately cleared and released**.
4. **Parent continuation**:
   - Root commit: `lanes[node_lane] = None`, the thread ends, and no through-line is drawn.
   - First parent: inherits `node_lane` in place with the same color, outputting a through-line `(node_lane, node_lane)`.
   - Other parents (merge commit): if a lane is already waiting for this parent, connect to it directly (`(node_lane, existing)`); otherwise take a new color, **preferring to reuse the first free column**, and only `push` when there is no free column, outputting `(node_lane, new)`.

### Color rules

`pick_color()`: starting from the cursor, find the palette index that is currently **not occupied by any active lane**, guaranteeing that side-by-side lines have different colors; the cursor advances so that colors change when lanes are swapped. When there are more than 8 active threads, color collisions are allowed (the rotation continues).

Key point: **color is bound to the thread, not the column**. When a column is reused it gets a new color, and the old thread's color ends together with the thread. This way the same line never changes color midway, and column reuse never puts two different threads of the same color side by side.

The `LANE_PALETTE` palette and `lanePalette` in the frontend `src/themes/sereneTheme.ts` **must be in exactly the same order**:

```
#5B8C7E #5C87A8 #9A7BA8 #C08552 #B2665E #6E9B62 #B08CA0 #4F9A9A
```

### refs encoding

`collect_refs()` scans:
- `refs/heads/*` → `branch:<name>`
- `refs/tags/*` → `tag:<name>` (first `peel_to_commit`; tags that cannot reach a commit are ignored)
- `refs/remotes/*` → `remote:origin/<name>`, skipping `/HEAD`

Sorted and deduplicated by `(kind, label)`. The frontend `src/lib/gitRefs.ts` parses them, and `CommitRow` shows only the first 3 and collapses the rest into `+N`.

### Pagination

The cost of `offset` pagination is that every request must **replay lane state from HEAD**, returning only rows with `index >= offset`. This keeps the `laneIndex` of the same commit identical on any page — the frontend's virtual-scroll paging depends on this.
Beyond 1000 entries it stops paging (`MAX_LIMIT`); this is an intentional simplification.

### Tests

`mod tests` inside `graph.rs` (using `testkit` to create real temporary repositories with fixed author/committer times):

- `linear_history_keeps_one_lane`
- `merge_allocates_right_lane_and_reclaims_it`
- `octopus_merge_uses_distinct_lanes_and_colors`
- `pagination_matches_a_single_window`
- `refs_are_attached_to_their_commits`
- `unborn_head_returns_empty_graph`
- `explicit_rev_limits_history_to_that_ref`

> Lesson: the first parent always stays in the node lane, so when "B's parent A is already in lane 0", the merge happens on A's row, not on B's row. Don't write assertions by intuition.

## Frontend: virtual scrolling and drawing

### Data

`src/hooks/useCommitGraph.ts`:

- `PAGE_SIZE = 200`, `LOAD_MORE_THRESHOLD = 12`.
- Returns `{ commits, loading, hasMore, error, loadMore }`.
- `loadMore()` appends using `commits.length` as the `offset`.
- There is a `generation` ref: after switching worktree/ref, stale responses are discarded.
- When `revision` (from `useWorkspaceStore`) changes, the first page is reloaded; this is used to refresh history after commit/discard/undo.

Parameter order: `useCommitGraph(worktreePath, revision = 0, rev?)`. A change in `rev` also triggers a reload.

### List

`CommitGraph.tsx` uses `useVirtualizer`:

```ts
useVirtualizer({
  count: commits.length,
  getScrollElement: () => scrollRef.current,
  estimateSize: () => rowHeight, // 40
  overscan: 12,
});
```

- The row height is fixed at 40px, so positions can be computed by index without measuring.
- Each row is absolutely positioned via `translateY(start)`.
- Switching worktrees calls `scrollToOffset(0)` and resets the detail panel.
- Scrolling to the 12th row from the bottom triggers `loadMore()`.
- Past 500px of scroll a floating 「回到顶部」 (Back to top) button appears at the bottom-right (`graph-back-top`); it moves above the detail overlay when that panel is open.

### Per-row SVG

`CommitRow.tsx` scale: `laneWidth = 16`, `rowHeight = 40`, `nodeCenterY = 20`, `nodeRadius = 4.5`.
Lane x coordinate: `laneIndex * 16 + 8` (the first line is 8px from the row start).

Connections use quadratic Bézier curves:

| Case | Path |
| --- | --- |
| Same-column pass-through `from == to` | `M x (isFirst ? 20 : 0) L x 40` |
| Merging into the node `toLane == nodeLane` | `M fx 0 C fx 10, tx 10, tx 20` |
| Branching out from the node `fromLane == nodeLane` | `M fx 20 C fx 30, tx 30, tx 40` |
| Full cross-column segment | `M fx 0 C fx 20, tx 20, tx 40` |

When the root commit has no through-line, add `M nodeX 0 L nodeX 20` so the node connects to the top edge.

Node: `<circle r=4.5 fill=laneColor stroke=#FFFFFF strokeWidth=1.5>`.

### Detail overlay

- After a commit is selected, the details are shown as an **absolutely positioned overlay** over the bottom of the list (`.commit-detail-overlay`), with a default height of `detailRatio` (0.7).
- `.commit-graph` must be `position: relative`, otherwise the overlay anchors to the window and spans the sidebar (a bug we hit).
- An 8px drag handle at the top: `pointerdown` starts it, `pointermove` computes the ratio with `(rect.bottom - clientY) / rect.height`, and `pointerup` calls `persistDetail()` to write to `settings.json`. While dragging, `detail-resizing` is added to `body` to change the cursor.
- Switching to the 「文件状态」 (File Status) tab unmounts `CommitGraph`, so the overlay disappears naturally.

### Edge states

| Case | Display |
| --- | --- |
| Loading the first page | Centered Spin in the list area |
| No commits (empty repository) | Empty-state copy `graph.emptyCommit` |
| Load failed | Error message + retry button |
| Everything loaded | Footer 「已加载全部 N 个提交」 (all N commits loaded) |
| More available | Footer 「已加载 N 个提交，滚动继续加载」 (N commits loaded, scroll to keep loading) |

## Integration points

Changing `CommitNode` fields requires updating **four places**: `models.rs`, `api/types.ts`, `graph.rs::build_row`, and the rendering in `CommitRow`/`CommitDetail`.
Changing the palette requires syncing two places: `graph.rs::LANE_PALETTE` and `sereneTheme.ts::lanePalette`, otherwise nodes and lines will have different colors.
Changing the `rev` semantics requires syncing: the ref computation in `RightPane`, the `useCommitGraph` parameters, and `ipc-contract.md`.
Changing the detail height: `useLayoutStore`, the clamp in `settings.rs`, and the drag computation in `CommitGraph`.
