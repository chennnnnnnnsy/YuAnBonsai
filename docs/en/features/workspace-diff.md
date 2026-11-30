# File Status and Diff

## Read: workspace status

Command `get_workspace_status(worktreePath)` → `src-tauri/src/git/status.rs::workspace_status`.

Implementation notes:

- Uses `repo.statuses()` with the options: `include_untracked`, `recurse_untracked_dirs`, `renames_head_to_index`, `renames_index_to_workdir`, `exclude_submodules`.
- Results are modeled as **one change**: the same file staged and then modified produces two entries (`staged=true` and `staged=false`).
- Status bit mapping:
  - Index side: `INDEX_NEW`→`added`, `INDEX_MODIFIED`→`modified`, `INDEX_DELETED`→`deleted`, `INDEX_RENAMED`→`renamed`, `INDEX_TYPECHANGE`→`typechange`
  - Worktree side: `WT_NEW`→`untracked`, `WT_MODIFIED`→`modified`, `WT_DELETED`→`deleted`, `WT_RENAMED`→`renamed`, `WT_TYPECHANGE`→`typechange`
  - `CONFLICTED` is recorded only once on the staged side as `conflicted`, to avoid duplication.
- Ordering: the staged group comes first, sorted by `path` ascending within a group.
- The frontend display order is **conflicts → staged → unstaged**; `WorkspaceView` regroups them and does not rely on backend order.

## Read: Diff

Commands and implementations:

| Scenario | Command | Implementation |
| --- | --- | --- |
| Single file in the worktree/index | `get_file_diff(worktreePath, filePath, staged)` | `status.rs::file_diff` |
| A file in a commit | `get_commit_file_diff(worktreePath, hash, filePath)` | `status.rs::commit_file_diff` |
| A file in a stash | `get_stash_file_diff(worktreePath, index, filePath)` | `status.rs::stash_file_diff` |

- `staged=true`: `diff_tree_to_index(head_tree, None)`; otherwise `diff_index_to_workdir`, with `include_untracked` / `recurse_untracked_dirs` / `show_untracked_content` enabled.
- For commits it usually uses `diff_tree_to_tree(parent_tree, commit_tree)` + `find_similar()` to detect renames; a root commit is diffed against an empty tree.
- Stash: diff against the first parent; **untracked files are in the third parent** (`stash@{n}^3`). When the first parent is empty, fall back to the third parent, and `stash_files` adds an `untracked` record.
- Structured output: `hunks[]` → `lines[]`, each line carrying `kind` (context/add/del) and line numbers on both sides.
- `MAX_DIFF_LINES = 4000`: beyond that, set `truncated=true` and stop collecting.
- Binary: `is_binary=true`, `hunks` is empty, and no exception is thrown.

## UI structure

`WorkspaceView` (`src/components/workspace/WorkspaceView.tsx`) has a commit bar at the top and a `SplitPane` below:

```
┌────────────────────────────────────┬──────────────────────────────┐
│ Conflicts (n)  [Cont][Skip][Abort] │                              │
│  ├ README.md                       │ (row click) single-pane Diff │
│ Staged (n)          [Unstage All]  │                              │
│  ├ src/config.ts     [−][⇔]        │                              │
│ Unstaged (n)     [Stage][Discard]  │                              │
│  ├ src/app.ts        [+][⇔]        │                              │
└────────────────────────────────────┴──────────────────────────────┘
```

Rules:

| Location | Behavior |
| --- | --- |
| Row click | Embedded **single-pane** `DiffView` on the right (unified, `@@` header + line numbers + signs) |
| End of a staged row | 「取消暂存」 (Unstage) button + 「两栏对比」 (side-by-side compare) icon (opens `DiffModal`) |
| End of an unstaged row | 「暂存」 (Stage) button + 「两栏对比」 (side-by-side compare) icon + a red 「丢弃」 (Discard) icon (`modal.confirm`, red warning that the change is unrecoverable) |
| End of a conflict row / row click | Opens the three-pane `MergeModal` (`MergeEditor`, 1280 wide) |
| Right side of the conflict group header | Continue / Skip (rebase only) / Abort (Popconfirm warns that resolved conflicts will be discarded) |
| Staged group header | Unstage All icon |
| Unstaged group header | Stage All + Discard All icons |
| Worktree clean | Shows only 「工作区干净 · <branch>」 (working tree clean · <branch>) and hides the three groups |

The conflict hint copy sits in the group header: while conflicts remain it shows 「还有冲突文件未解决」 (some conflicted files are still unresolved) with the count; once they are cleared but the operation is still in progress it shows 「逐个选中，用三栏合并挑选保留的行；全部解决后点右侧「继续」」 (pick each file and keep lines in the three-way editor, then press Continue on the right).

## Write operations

`src-tauri/src/git/actions.rs`:

| Operation | Implementation | Notes |
| --- | --- | --- |
| Stage | `git add -- <path>` | Paths are separated with `--` so a leading `-` is not treated as an option |
| Unstage | `git restore --staged`; for unborn HEAD, fall back to `git rm --cached -r --quiet` | An empty repository has no HEAD |
| Stage all | `git add -A -- .` | |
| Unstage all | `git restore --staged -- .` | |
| Discard one | For tracked files, `git restore --source=HEAD --staged --worktree -- <path>`; for untracked files, `git clean -fd -- <path>` | Restore fails in an empty repository → `DISCARD_FAILED` |
| Discard all | Restore everything first, then `git clean -fd` when `includeUntracked` is set | Irreversible |
| Commit | `git commit -F -`, with the message passed via stdin | Empty messages are rejected locally (`COMMIT_MESSAGE_EMPTY`); both `nothing to commit` and `no changes added to commit` map to `NOTHING_TO_COMMIT` |
| Stash | `git stash push --include-untracked [-m msg]` | On a clean worktree git exits 0 but prints `No local changes to save` → mapped to `STASH_EMPTY` |

All write operations in the frontend `useWorkspaceStore` return `AppErrorPayload | null` and **do not write the global error**; the caller displays them in place (especially needed for the inline row operations in the list).
After a successful commit, `revision += 1` triggers a reload of `useCommitGraph`.

## Split panes and ratio

`SplitPane` (`src/components/workspace/SplitPane.tsx`):

- Left list / right preview, 40/60 by default.
- A 5px separator in the middle: `pointerdown` starts dragging, `pointermove` updates the ratio, and `pointerup` calls `useLayoutStore.persist()` to write `settings.json`.
- The ratio is clamped to 0.2 ~ 0.7 so neither side can be dragged into an unusable state.
- File status and stash **share** the same ratio.

`DiffModal` (two panes):

- `buildRows(diff)` aligns runs of del/add by line number into two columns, with the hunk header on its own row.
- Untracked files (`staged=false && status=untracked`) degrade to a single-pane full-file addition.
- Binary / empty / truncated states each have their own hint.

## Stash view

`StashView`:

- Header: `贮藏 · stash@N` (Stash · stash@N), subtitle `On branch: message · 时间` (On branch: message · time) with the message truncated.
- Body: a `SplitPane` with the file list on the left and a single-pane preview on the right; the icon at the end of a row opens the two-pane `DiffModal` (passing `stashIndex`).
- Apply / Pop / Drop live in the stash section of the right-pane `ActionBar` (Popconfirm warns that it cannot be undone).

## Integration points

- Changing the status enum: the `status.rs` mapping + `src/lib/fileStatus.ts` (letter badge/copy) + `file-row` styles + i18n.
- Changing groups or group-header actions: the `Group` component in `WorkspaceView` and the `.file-group*` CSS.
- Changing the Diff structure: `models.rs`, `types.ts`, `DiffView` (single pane), `DiffModal` (two panes), `MergeEditor` (three panes), and the `status.rs` tests.
- Changing the ratio range: keep the clamp in `settings.rs`, `useLayoutStore`, and the README explanation consistent (three places).
