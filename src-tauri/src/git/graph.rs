//! 模块 A：提交历史 DAG 的车道分配（技术方案 4.1）。
//!
//! 核心思路是「活动车道表」：
//! - 每个车道记录它正在等待的提交（`target`）和线程颜色（`color`）。
//! - 从 HEAD 出发按拓扑序遍历，提交到达时，所有 target 等于它的车道都会汇入它；
//!   下标最小的那条车道作为节点所在车道，其余车道画合并线后立即释放。
//! - 第一个父提交沿用节点车道（历史主线不断），其余父提交优先复用刚释放的车道，
//!   没有空位时追加到最右侧；被释放的列因此可以循环使用，不会无限向右生长。
//! - 颜色绑定在线程而不是列上：车道被新线程复用时换新色，旧线程的颜色随它一起结束，
//!   这样多分支合并时不会出现同一根线中途变色。

use std::collections::HashMap;

use git2::{Commit, Oid, Repository, Sort};

use crate::error::{AppError, AppResult};
use crate::git::repo;
use crate::models::{CommitNode, GraphLine};

/// 与前端 `src/themes/sereneTheme.ts` 的 `lanePalette` 保持完全一致的顺序。
pub const LANE_PALETTE: [&str; 8] = [
    "#5B8C7E", // sage
    "#5C87A8", // mist blue
    "#9A7BA8", // muted violet
    "#C08552", // amber
    "#B2665E", // clay
    "#6E9B62", // moss
    "#B08CA0", // mauve
    "#4F9A9A", // teal
];

const DEFAULT_LIMIT: usize = 200;
const MAX_LIMIT: usize = 1000;

/// 一条活动车道：正在等待 `target` 这个提交出现。
#[derive(Clone, Copy)]
struct Lane {
    target: Oid,
    color: usize,
}

fn palette(index: usize) -> &'static str {
    LANE_PALETTE[index % LANE_PALETTE.len()]
}

fn line(from: usize, to: usize, color: usize) -> GraphLine {
    GraphLine {
        from_lane: from as u32,
        to_lane: to as u32,
        color: palette(color).to_string(),
    }
}

/// 5.2 `get_commit_graph(worktree_path, limit, offset) -> CommitNode[]`
///
/// 默认遍历当前 worktree 的 HEAD；传入 `rev` 时遍历该引用（远程分支 / 标签）。
/// offset 分页时从头重放车道状态，保证同一提交在任何一页里的 laneIndex 都一致
/// （前端虚拟滚动翻页依赖这一点）。
pub fn commit_graph(
    path: &str,
    limit: usize,
    offset: usize,
    rev: Option<&str>,
) -> AppResult<Vec<CommitNode>> {
    let repo = repo::open_repository(path)?;
    let limit = if limit == 0 {
        DEFAULT_LIMIT
    } else {
        limit.min(MAX_LIMIT)
    };

    // 空仓库或 unborn HEAD：没有历史可画，返回空而不是报错。
    // 指定 rev 时（远程分支 / 标签）先解析到提交，解析失败明确报 INVALID_REF。
    let head = match rev {
        Some(name) if !name.trim().is_empty() => repo
            .revparse_single(name)
            .and_then(|object| object.peel_to_commit())
            .map_err(|error| {
                AppError::new("INVALID_REF", format!("无法解析引用 {name}"))
                    .with_detail(error.message().to_string())
            })?,
        _ => match repo.head().and_then(|head| head.peel_to_commit()) {
            Ok(commit) => commit,
            Err(_) => return Ok(Vec::new()),
        },
    };

    let mut walk = repo.revwalk()?;
    walk.set_sorting(Sort::TOPOLOGICAL | Sort::TIME)?;
    walk.push(head.id())?;

    let refs = collect_refs(&repo);
    let mut lanes: Vec<Option<Lane>> = Vec::new();
    let mut cursor = 0usize;
    let mut rows: Vec<CommitNode> = Vec::with_capacity(limit);
    let mut index = 0usize;

    for oid in walk.take(offset.saturating_add(limit)) {
        let commit = repo.find_commit(oid?)?;
        let row = build_row(&commit, &mut lanes, &mut cursor, &refs);
        if index >= offset {
            rows.push(row);
        }
        index += 1;
    }

    Ok(rows)
}

fn build_row(
    commit: &Commit<'_>,
    lanes: &mut Vec<Option<Lane>>,
    cursor: &mut usize,
    refs: &HashMap<Oid, Vec<String>>,
) -> CommitNode {
    let oid = commit.id();

    // 1. 哪些车道正在等待这个提交？下标最小的作为节点车道。
    let incoming: Vec<usize> = lanes
        .iter()
        .enumerate()
        .filter_map(|(index, lane)| match lane {
            Some(lane) if lane.target == oid => Some(index),
            _ => None,
        })
        .collect();

    let node_lane = match incoming.first() {
        Some(&index) => index,
        // 没有任何车道等待它：说明这是一条线程的起点（当前只有 HEAD 一行的场景）。
        None => {
            let color = pick_color(lanes, cursor);
            lanes.push(Some(Lane { target: oid, color }));
            lanes.len() - 1
        }
    };
    let node_color = lanes[node_lane]
        .expect("节点所在车道一定处于活动状态")
        .color;

    let mut lines: Vec<GraphLine> = Vec::new();

    // 2. 与本提交无关的车道竖直穿过这一行。
    for (index, lane) in lanes.iter().enumerate() {
        if let Some(lane) = lane {
            if index != node_lane && lane.target != oid {
                lines.push(line(index, index, lane.color));
            }
        }
    }

    // 3. 其余等待它的车道汇入节点，画完即释放，供后续父提交复用。
    for &index in &incoming {
        if index == node_lane {
            continue;
        }
        let color = lanes[index].expect("合并车道处于活动状态").color;
        lines.push(line(index, node_lane, color));
        lanes[index] = None;
    }

    let parents: Vec<Oid> = commit.parent_ids().collect();

    // 4. 父提交接续车道。
    match parents.split_first() {
        // 根提交：线程到此为止，车道回收。
        None => {
            lanes[node_lane] = None;
        }
        Some((first, rest)) => {
            // 主线：第一个父提交原地沿用当前车道，颜色不变。
            lanes[node_lane] = Some(Lane {
                target: *first,
                color: node_color,
            });
            lines.push(line(node_lane, node_lane, node_color));

            // 合并提交的其余父提交：已经有人在等的直接接过去，否则占用空列/新列。
            for parent in rest {
                if let Some(existing) = lanes
                    .iter()
                    .position(|lane| matches!(lane, Some(lane) if lane.target == *parent))
                {
                    let color = lanes[existing].expect("已存在的父提交车道").color;
                    lines.push(line(node_lane, existing, color));
                    continue;
                }

                let color = pick_color(lanes, cursor);
                let index = match lanes.iter().position(Option::is_none) {
                    Some(free) => {
                        lanes[free] = Some(Lane {
                            target: *parent,
                            color,
                        });
                        free
                    }
                    None => {
                        lanes.push(Some(Lane {
                            target: *parent,
                            color,
                        }));
                        lanes.len() - 1
                    }
                };
                lines.push(line(node_lane, index, color));
            }
        }
    }

    CommitNode {
        hash: oid.to_string(),
        short_hash: oid.to_string().chars().take(7).collect(),
        parents: parents.iter().map(|parent| parent.to_string()).collect(),
        author: commit.author().name().unwrap_or("未知作者").to_string(),
        timestamp: commit.time().seconds(),
        message: commit
            .summary()
            .unwrap_or("（无提交信息）")
            .to_string(),
        refs: refs.get(&oid).cloned().unwrap_or_default(),
        lane_index: node_lane as u32,
        lane_color: palette(node_color).to_string(),
        lines,
    }
}

/// 选一个当前没有线程占用的颜色，保证并排的几条线不同色。
fn pick_color(lanes: &[Option<Lane>], cursor: &mut usize) -> usize {
    let used: Vec<usize> = lanes.iter().flatten().map(|lane| lane.color).collect();
    for step in 0..LANE_PALETTE.len() {
        let candidate = (*cursor + step) % LANE_PALETTE.len();
        if !used.contains(&candidate) {
            *cursor = (candidate + 1) % LANE_PALETTE.len();
            return candidate;
        }
    }
    // 活动线程超过色板容量时只能允许撞色，游标继续轮转。
    let candidate = *cursor;
    *cursor = (candidate + 1) % LANE_PALETTE.len();
    candidate
}

/// 收集 oid -> 引用标签。标签沿用 `kind:name` 编码，前端据此显示图标：
/// `branch:main`、`remote:origin/main`、`tag:v0.1.0`。
fn collect_refs(repo: &Repository) -> HashMap<Oid, Vec<String>> {
    let mut collected: HashMap<Oid, Vec<(u8, String)>> = HashMap::new();
    let Ok(references) = repo.references() else {
        return HashMap::new();
    };

    for reference in references.flatten() {
        let Some(name) = reference.name() else {
            continue;
        };
        let (kind, label) = if let Some(rest) = name.strip_prefix("refs/heads/") {
            (0u8, format!("branch:{rest}"))
        } else if let Some(rest) = name.strip_prefix("refs/tags/") {
            (1, format!("tag:{rest}"))
        } else if let Some(rest) = name.strip_prefix("refs/remotes/") {
            if rest.ends_with("/HEAD") {
                continue;
            }
            (2, format!("remote:{rest}"))
        } else {
            continue;
        };
        let Ok(commit) = reference.peel_to_commit() else {
            continue;
        };
        collected.entry(commit.id()).or_default().push((kind, label));
    }

    collected
        .into_iter()
        .map(|(oid, mut entries)| {
            entries.sort();
            entries.dedup();
            (
                oid,
                entries
                    .into_iter()
                    .map(|(_, label)| label)
                    .collect::<Vec<_>>(),
            )
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use std::fs;
    use std::path::PathBuf;
    use std::process::Command;
    use std::sync::atomic::{AtomicU32, Ordering};

    use super::commit_graph;
    use crate::models::CommitNode;

    static COUNTER: AtomicU32 = AtomicU32::new(0);

    /// 每个测试一个真实 Git 仓库，日期写死保证 `--topo-order` 的结果稳定。
    struct Fixture {
        dir: PathBuf,
    }

    impl Fixture {
        fn new() -> Self {
            let id = COUNTER.fetch_add(1, Ordering::SeqCst);
            let dir = std::env::temp_dir()
                .join(format!("yuanbonsai-graph-{}-{id}", std::process::id()));
            fs::create_dir_all(&dir).expect("创建临时目录");
            let fixture = Self { dir };
            fixture.git(&["init", "-b", "main"]);
            fixture.git(&["config", "user.email", "test@yuanbonsai.dev"]);
            fixture.git(&["config", "user.name", "YuAnBonsai Test"]);
            fixture
        }

        fn git(&self, args: &[&str]) {
            self.git_at(args, 0);
        }

        fn git_at(&self, args: &[&str], stamp: u32) {
            let date = format!("2024-01-01T00:00:{stamp:02}+00:00");
            let output = Command::new("git")
                .arg("-C")
                .arg(&self.dir)
                .args(args)
                .env("GIT_AUTHOR_DATE", &date)
                .env("GIT_COMMITTER_DATE", &date)
                .output()
                .expect("系统 Git 不可用");
            assert!(
                output.status.success(),
                "git {args:?} 失败：{}",
                String::from_utf8_lossy(&output.stderr)
            );
        }

        fn write(&self, name: &str, content: &str) {
            fs::write(self.dir.join(name), content).expect("写测试文件");
        }

        fn commit(&self, file: &str, message: &str, stamp: u32) {
            self.write(file, message);
            self.git(&["add", file]);
            self.git_at(&["commit", "-m", message], stamp);
        }

        fn graph(&self, limit: usize, offset: usize) -> Vec<CommitNode> {
            commit_graph(self.dir.to_str().expect("临时路径是 UTF-8"), limit, offset, None)
                .expect("读取提交图")
        }

        fn graph_for(&self, rev: &str) -> Vec<CommitNode> {
            commit_graph(
                self.dir.to_str().expect("临时路径是 UTF-8"),
                50,
                0,
                Some(rev),
            )
            .expect("读取指定引用的提交图")
        }
    }

    impl Drop for Fixture {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.dir);
        }
    }

    fn find<'a>(rows: &'a [CommitNode], message: &str) -> &'a CommitNode {
        rows.iter()
            .find(|row| row.message == message)
            .unwrap_or_else(|| panic!("找不到提交 {message}"))
    }

    #[test]
    fn linear_history_keeps_one_lane() {
        let fixture = Fixture::new();
        fixture.commit("a.txt", "A", 1);
        fixture.commit("b.txt", "B", 2);
        fixture.commit("c.txt", "C", 3);

        let rows = fixture.graph(10, 0);
        let lanes: Vec<u32> = rows.iter().map(|row| row.lane_index).collect();
        assert_eq!(lanes, vec![0, 0, 0]);
        assert!(rows.iter().all(|row| row.lane_color == "#5B8C7E"));
        assert!(rows[..2]
            .iter()
            .all(|row| row.lines.iter().all(|line| line.from_lane == 0 && line.to_lane == 0)));

        let root = rows.last().expect("至少一行");
        assert_eq!(root.message, "A");
        assert!(root.lines.is_empty(), "根提交不应再向下伸出连线");
    }

    #[test]
    fn merge_allocates_right_lane_and_reclaims_it() {
        let fixture = Fixture::new();
        fixture.commit("a.txt", "A", 1);
        fixture.git(&["checkout", "-b", "feat"]);
        fixture.commit("b.txt", "B", 2);
        fixture.git(&["checkout", "main"]);
        fixture.commit("c.txt", "C", 3);
        fixture.git_at(&["merge", "--no-ff", "-m", "M", "feat"], 4);

        let rows = fixture.graph(10, 0);
        let messages: Vec<&str> = rows.iter().map(|row| row.message.as_str()).collect();
        assert_eq!(messages, vec!["M", "C", "B", "A"]);

        let merge = find(&rows, "M");
        assert_eq!(merge.lane_index, 0);
        assert_eq!(merge.parents.len(), 2);
        assert!(
            merge
                .lines
                .iter()
                .any(|line| line.from_lane == 0 && line.to_lane == 1),
            "合并提交应为第二个父提交向右开出车道 1：{:?}",
            merge.lines
        );

        let c = find(&rows, "C");
        assert_eq!(c.lane_index, 0);
        assert!(
            c.lines
                .iter()
                .any(|line| line.from_lane == 1 && line.to_lane == 1),
            "分叉线程应在车道 1 直通：{:?}",
            c.lines
        );

        let b = find(&rows, "B");
        assert_eq!(b.lane_index, 1);
        assert!(
            b.lines
                .iter()
                .any(|line| line.from_lane == 1 && line.to_lane == 1),
            "B 应带着自己的线程继续等 A，而不是提前拐进车道 0：{:?}",
            b.lines
        );

        // A 是两条线程的共同祖先：节点落在车道 0，车道 1 在此汇入。
        let a = find(&rows, "A");
        assert_eq!(a.lane_index, 0);
        assert!(
            a.lines
                .iter()
                .any(|line| line.from_lane == 1 && line.to_lane == 0),
            "车道 1 应在 A 处合并进车道 0：{:?}",
            a.lines
        );
        assert!(
            a.lines.iter().all(|line| line.from_lane != 0 || line.to_lane != 0),
            "根提交没有父提交，不应再向下伸出主线：{:?}",
            a.lines
        );
    }

    #[test]
    fn octopus_merge_uses_distinct_lanes_and_colors() {
        let fixture = Fixture::new();
        fixture.commit("a.txt", "A", 1);
        fixture.git(&["checkout", "-b", "b1"]);
        fixture.commit("b1.txt", "B1", 2);
        fixture.git(&["checkout", "main"]);
        fixture.git(&["checkout", "-b", "b2"]);
        fixture.commit("b2.txt", "B2", 3);
        fixture.git(&["checkout", "main"]);
        fixture.commit("c.txt", "C", 4);
        fixture.git_at(&["merge", "--no-ff", "-m", "O", "b1", "b2"], 5);

        let rows = fixture.graph(10, 0);
        let octopus = find(&rows, "O");
        assert_eq!(octopus.lane_index, 0);
        assert_eq!(octopus.parents.len(), 3);
        let targets: Vec<u32> = octopus.lines.iter().map(|line| line.to_lane).collect();
        assert!(targets.contains(&1), "应开出车道 1：{:?}", octopus.lines);
        assert!(targets.contains(&2), "应开出车道 2：{:?}", octopus.lines);

        let lane_one = octopus
            .lines
            .iter()
            .find(|line| line.to_lane == 1)
            .expect("车道 1 的连线");
        let lane_two = octopus
            .lines
            .iter()
            .find(|line| line.to_lane == 2)
            .expect("车道 2 的连线");
        assert_ne!(lane_one.color, lane_two.color);
        assert_ne!(lane_one.color, octopus.lane_color);
    }

    #[test]
    fn pagination_matches_a_single_window() {
        let fixture = Fixture::new();
        for index in 0..12u32 {
            fixture.commit(&format!("f{index}.txt"), &format!("C{index}"), index + 1);
        }

        let first = fixture.graph(5, 0);
        let second = fixture.graph(5, 5);
        let combined: Vec<String> = first
            .iter()
            .chain(second.iter())
            .map(|row| row.hash.clone())
            .collect();
        let window: Vec<String> = fixture
            .graph(10, 0)
            .iter()
            .map(|row| row.hash.clone())
            .collect();

        assert_eq!(combined, window, "分页结果必须与一次性读取的前 10 行一致");
    }

    #[test]
    fn refs_are_attached_to_their_commits() {
        let fixture = Fixture::new();
        fixture.commit("a.txt", "A", 1);
        fixture.git(&["tag", "v0.1.0"]);
        fixture.git(&["branch", "feat"]);

        let rows = fixture.graph(10, 0);
        let head = &rows[0];
        assert!(head.refs.contains(&"branch:main".to_string()), "{:?}", head.refs);
        assert!(head.refs.contains(&"branch:feat".to_string()), "{:?}", head.refs);
        assert!(head.refs.contains(&"tag:v0.1.0".to_string()), "{:?}", head.refs);
    }

    #[test]
    fn explicit_rev_limits_history_to_that_ref() {
        let fixture = Fixture::new();
        fixture.commit("a.txt", "base", 1);
        fixture.git(&["branch", "side"]);
        fixture.git(&["checkout", "-q", "side"]);
        fixture.commit("side.txt", "side only", 2);
        fixture.git(&["checkout", "-q", "main"]);
        fixture.commit("main.txt", "main only", 3);

        let main_rows = fixture.graph_for("refs/heads/main");
        assert_eq!(main_rows[0].message, "main only");
        assert!(!main_rows.iter().any(|row| row.message == "side only"));

        let side_rows = fixture.graph_for("refs/heads/side");
        assert_eq!(side_rows[0].message, "side only");
        assert!(!side_rows.iter().any(|row| row.message == "main only"));

        let missing = commit_graph(
            fixture.dir.to_str().expect("临时路径是 UTF-8"),
            10,
            0,
            Some("refs/heads/nope"),
        );
        assert_eq!(missing.expect_err("未知引用应报错").code, "INVALID_REF");
    }

    #[test]
    fn unborn_head_returns_empty_graph() {
        let fixture = Fixture::new();
        assert!(fixture.graph(10, 0).is_empty());
    }
}
