# YuAnBonsai Developer Documentation

> The Chinese originals live in [`../`](../).

This set of documents describes **how the code works and what a change ripples into**, and is mainly meant as context for future developers and AI assistants.
Installation and usage instructions live in the repository-root `README.md` and are not repeated here.

- Body text is English; code identifiers, commands, and type names keep their original English form.
- All paths are relative to the repository root.
- The Chinese version lives in `../` and mirrors this document section by section.

## Suggested reading order

1. [architecture.md](architecture.md) — tech stack, process model, layering, and directory tree. Build the big picture first.
2. [data-model.md](data-model.md) — how Rust structs map to TS types, and what each field means.
3. [ipc-contract.md](ipc-contract.md) — signatures, return values, and error codes of the 57 Tauri commands.
4. Then read the feature chapters by task:
   - [features/projects-worktrees.md](features/projects-worktrees.md)
   - [features/branches-tags.md](features/branches-tags.md)
   - [features/commit-graph.md](features/commit-graph.md)
   - [features/workspace-diff.md](features/workspace-diff.md)
   - [features/operations.md](features/operations.md)
5. [dev-guide.md](dev-guide.md) — build, test, debug, common pitfalls, and known limitations.
6. [history.md](history.md) — what landed in each phase and why (useful when tracing where a capability came from).

## Documentation map

| File | Questions it answers | When to read |
| --- | --- | --- |
| `architecture.md` | What layers make up the app? Where does state live? How does data flow through one operation? | First contact with the code, adding a new feature |
| `data-model.md` | What does a field mean? How do Rust and TS correspond? Which values can an enum take? | Changing data structures, adding fields |
| `ipc-contract.md` | Which commands exist? What are their arguments and returns? Which error codes can they throw? | Adding/changing frontend calls, troubleshooting error messages |
| `features/projects-worktrees.md` | Where is the project list stored? How are worktrees created/deleted? What are the binding rules? | Touching projects, worktrees, startup logic |
| `features/branches-tags.md` | How are branch names validated? What are the boundaries of checkout/merge/delete? How are tags created? | Touching branch operations, the manage-branches modal |
| `features/commit-graph.md` | How are lanes assigned? What are the color rules? How do pagination and virtual scrolling cooperate? | Touching commit history, graph rendering |
| `features/workspace-diff.md` | How are file statuses classified? How do stage/discard/preview work? What is the Diff structure? | Touching file status, the Diff modal |
| `features/operations.md` | How does the merge/rebase state machine work? How are the three conflict sides aligned? stash and network operations? | Touching the operation bar, conflict resolution, sync |
| `dev-guide.md` | How do I run it? How do I write tests? What are the pitfalls? | Before every development session |
| `history.md` | Which phase introduced a capability, and what were the trade-offs? | Tracing design decisions, writing release notes |

## Quick lookup: where to look for what

| Requirement | Main files |
| --- | --- |
| Top bar buttons, project management entry | `src/components/layout/TopNav.tsx`, `src/components/project/ProjectModals.tsx` |
| Sidebar grouping, collapsing, worktree list | `src/components/layout/Sidebar.tsx` |
| Branch row, branch actions, open directory | `src/components/layout/ActionBar.tsx` |
| Tabs and content routing | `src/components/layout/RightPane.tsx` |
| Commit history and details | `src/components/graph/*`, `src/hooks/useCommitGraph.ts` |
| File status / stash / Diff | `src/components/workspace/*` |
| Three-pane conflict merge | `src/components/merge/MergeEditor.tsx`, `src/components/workspace/MergeModal.tsx` |
| Global state | `src/stores/*.ts` |
| IPC wrappers and types | `src/api/git.ts`, `src/api/types.ts`, `src/api/errors.ts` |
| Git read operations (git2) | `src-tauri/src/git/repo.rs`, `graph.rs`, `status.rs`, `merge.rs` |
| Git write operations (CLI) | `src-tauri/src/git/actions.rs`, `sync.rs`, `branch_ops.rs`, `worktree.rs` |
| Project/settings persistence | `src-tauri/src/projects.rs`, `settings.rs`, `open_with.rs` |
| Command registration | `src-tauri/src/main.rs` |
| Theme and styles | `src/themes/sereneTheme.ts`, `src/styles/global.css` |
| Copy / text | `src/i18n/messages.ts` |

## Terminology

| Term | Meaning |
| --- | --- |
| project | A local Git repository, uniquely identified by the **absolute path of its main worktree** |
| worktree | A directory checked out by `git worktree`; the main worktree is the repository root |
| binding | The branch currently checked out in a worktree; a local branch is bound by at most one worktree |
| operation | An in-progress merge / rebase (the backend also recognizes cherry-pick / revert) |
| three sides | base (common ancestor) / ours (current branch) / theirs (being merged in or to be replayed) of a conflicted file |
| role key | The backend returns `current` / `incoming` / `upstream` / `replay` instead of Chinese labels, and the frontend translates them |

## Maintenance conventions

1. **Changing an IPC command**: update all four places in sync — `ipc-contract.md`, `data-model.md`, `src/api/git.ts`, `src-tauri/src/main.rs`.
2. **Changing a `CommitNode` field**: update the Rust `models.rs`, the TS `types.ts`, the construction in `graph.rs`, the `CommitRow` rendering, and the `graph.rs` tests.
3. **Changing the file status enum**: update the mapping in `status.rs`, `src/lib/fileStatus.ts`, the `file-row` styles, and the i18n keys.
4. **Adding user-visible copy**: always add both the `zh` and `en` entries in `messages.ts`; do not hard-code Chinese.
5. **Adding a command**: register it in `generate_handler!` in `main.rs`, otherwise frontend calls get "command not found".
6. **Documentation updates**: when feature behavior changes, update the "Integration points" subsection of the corresponding feature chapter; pure refactors do not need diagram changes.

Last verified: Phase 7 (2026-11-29).
