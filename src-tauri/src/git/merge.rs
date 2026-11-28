//! 行级三方合并（diff3）。
//!
//! 冲突文件在 index 里有三个 stage：1 = 共同祖先（base）、2 = 当前分支（ours）、
//! 3 = 对方（theirs）。这里把三方按 base 对齐成若干块，前端拿到的就是可以直接
//! 并排渲染、逐块取舍的数据，而不是一堆 `<<<<<<<` 标记。
//!
//! 对齐用「base 与两侧的公共子序列」做锚点：两侧都匹配到的 base 行就是安全的同步点，
//! 两个同步点之间的片段按三方是否变化归类。这样即使某个文件没有可用锚点，也只会退化成
//! 一个大的冲突块，而不会把两侧内容错位拼在一起。

use std::path::Path;

use crate::error::{AppError, AppResult};
use crate::git::{cli, operation, repo};
use crate::models::{ConflictChunk, ConflictFile};

/// 单侧超过这个行数就不做逐行对齐，界面退化成「整文件采用我方/对方」。
const MAX_ALIGN_LINES: usize = 20_000;
/// LCS 动态规划矩阵的单元格上限（约 2800×2800），防止超大文件把内存吃光。
const MAX_LCS_CELLS: usize = 8_000_000;

fn split_lines(content: &str) -> (Vec<String>, bool) {
    let mut lines: Vec<String> = content.split('\n').map(str::to_string).collect();
    let trailing = lines.last().map(String::is_empty).unwrap_or(false);
    if trailing {
        lines.pop();
    }
    (lines, trailing)
}

fn blob_text(repository: &git2::Repository, oid: git2::Oid) -> Option<Vec<u8>> {
    repository.find_blob(oid).ok().map(|blob| blob.content().to_vec())
}

fn stage_entry(index: &git2::Index, path: &str, stage: i32) -> Option<git2::Oid> {
    index
        .get_path(Path::new(path), stage)
        .map(|entry| entry.id)
}

/// 三方内容对齐成块。
fn build_chunks(
    base: &[String],
    ours: &[String],
    theirs: &[String],
) -> Vec<ConflictChunk> {
    let mut chunks: Vec<ConflictChunk> = Vec::new();

    let our_pairs = lcs_pairs(base, ours);
    let their_pairs = lcs_pairs(base, theirs);

    let mut their_map = std::collections::HashMap::with_capacity(their_pairs.len());
    for (base_index, their_index) in their_pairs {
        their_map.insert(base_index, their_index);
    }

    let anchors: Vec<(usize, usize, usize)> = our_pairs
        .into_iter()
        .filter_map(|(base_index, our_index)| {
            their_map
                .get(&base_index)
                .map(|their_index| (base_index, our_index, *their_index))
        })
        .collect();

    let (mut base_cursor, mut ours_cursor, mut theirs_cursor) = (0usize, 0usize, 0usize);

    for (base_index, our_index, their_index) in anchors {
        if base_index < base_cursor || our_index < ours_cursor || their_index < theirs_cursor {
            continue;
        }
        push_region(
            &mut chunks,
            &base[base_cursor..base_index],
            &ours[ours_cursor..our_index],
            &theirs[theirs_cursor..their_index],
            base_cursor,
            ours_cursor,
            theirs_cursor,
        );
        push_same(
            &mut chunks,
            &base[base_index],
            &ours[our_index],
            &theirs[their_index],
            base_index,
            our_index,
            their_index,
        );
        base_cursor = base_index + 1;
        ours_cursor = our_index + 1;
        theirs_cursor = their_index + 1;
    }

    push_region(
        &mut chunks,
        &base[base_cursor..],
        &ours[ours_cursor..],
        &theirs[theirs_cursor..],
        base_cursor,
        ours_cursor,
        theirs_cursor,
    );

    chunks
}

fn push_same(
    chunks: &mut Vec<ConflictChunk>,
    base_line: &String,
    ours_line: &String,
    theirs_line: &String,
    base_index: usize,
    ours_index: usize,
    theirs_index: usize,
) {
    if let Some(last) = chunks.last_mut() {
        if last.kind == "same" {
            last.base_lines.push(base_line.clone());
            last.ours_lines.push(ours_line.clone());
            last.theirs_lines.push(theirs_line.clone());
            return;
        }
    }
    chunks.push(ConflictChunk {
        kind: "same".into(),
        base_start: base_index as u32 + 1,
        ours_start: ours_index as u32 + 1,
        theirs_start: theirs_index as u32 + 1,
        base_lines: vec![base_line.clone()],
        ours_lines: vec![ours_line.clone()],
        theirs_lines: vec![theirs_line.clone()],
    });
}

fn push_region(
    chunks: &mut Vec<ConflictChunk>,
    base: &[String],
    ours: &[String],
    theirs: &[String],
    base_start: usize,
    ours_start: usize,
    theirs_start: usize,
) {
    if ours.is_empty() && theirs.is_empty() {
        return;
    }

    let kind = if ours == theirs && theirs == base {
        "same"
    } else if ours == base {
        "theirs"
    } else if theirs == base {
        "ours"
    } else if ours == theirs {
        "both"
    } else {
        "conflict"
    };

    chunks.push(ConflictChunk {
        kind: kind.into(),
        base_start: base_start as u32 + 1,
        ours_start: ours_start as u32 + 1,
        theirs_start: theirs_start as u32 + 1,
        base_lines: base.to_vec(),
        ours_lines: ours.to_vec(),
        theirs_lines: theirs.to_vec(),
    });
}

/// 返回两侧公共子序列的下标对（base 下标, 另一侧下标），均为递增。
fn lcs_pairs(base: &[String], side: &[String]) -> Vec<(usize, usize)> {
    let rows = base.len();
    let columns = side.len();
    if rows == 0 || columns == 0 {
        return Vec::new();
    }
    if rows.saturating_mul(columns) > MAX_LCS_CELLS {
        // 文件太大：只保留首尾完全相同的行，中间整段交给用户处理
        let mut pairs = Vec::new();
        let mut prefix = 0;
        while prefix < rows && prefix < columns && base[prefix] == side[prefix] {
            pairs.push((prefix, prefix));
            prefix += 1;
        }
        let mut suffix = 0;
        while suffix + prefix < rows
            && suffix + prefix < columns
            && base[rows - 1 - suffix] == side[columns - 1 - suffix]
        {
            suffix += 1;
        }
        for offset in 0..suffix {
            pairs.push((rows - 1 - offset, columns - 1 - offset));
        }
        pairs.sort_unstable();
        return pairs;
    }

    let width = columns + 1;
    let mut table = vec![0u32; (rows + 1) * width];
    for row in (0..rows).rev() {
        for column in (0..columns).rev() {
            table[row * width + column] = if base[row] == side[column] {
                table[(row + 1) * width + column + 1] + 1
            } else {
                table[(row + 1) * width + column].max(table[row * width + column + 1])
            };
        }
    }

    let mut pairs = Vec::new();
    let (mut row, mut column) = (0usize, 0usize);
    while row < rows && column < columns {
        if base[row] == side[column] {
            pairs.push((row, column));
            row += 1;
            column += 1;
        } else if table[(row + 1) * width + column] >= table[row * width + column + 1] {
            row += 1;
        } else {
            column += 1;
        }
    }
    pairs
}

/// 读取一个冲突文件的三方内容。
pub fn conflict_file(worktree_path: &str, path: &str) -> AppResult<ConflictFile> {
    let repository = repo::open_repository(worktree_path)?;
    let mut index = repository.index()?;
    index.read(true)?;

    let base_oid = stage_entry(&index, path, 1);
    let ours_oid = stage_entry(&index, path, 2);
    let theirs_oid = stage_entry(&index, path, 3);

    if base_oid.is_none() && ours_oid.is_none() && theirs_oid.is_none() {
        return Err(AppError::new(
            "NOT_CONFLICTED",
            format!("{path} 当前不在冲突状态"),
        ));
    }

    let base_bytes = base_oid.and_then(|oid| blob_text(&repository, oid));
    let ours_bytes = ours_oid.and_then(|oid| blob_text(&repository, oid));
    let theirs_bytes = theirs_oid.and_then(|oid| blob_text(&repository, oid));

    let is_binary = [&base_bytes, &ours_bytes, &theirs_bytes]
        .into_iter()
        .flatten()
        .any(|bytes| bytes.iter().take(8000).any(|byte| *byte == 0));

    let state = operation::state(worktree_path)?;
    let (ours_label, theirs_label) = operation::conflict_labels(&state.kind);

    if is_binary {
        return Ok(ConflictFile {
            path: path.to_string(),
            is_binary: true,
            ours_total: 0,
            theirs_total: 0,
            base_total: 0,
            trailing_newline: true,
            truncated: false,
            ours_label,
            theirs_label,
            chunks: Vec::new(),
        });
    }

    let base_present = base_oid.is_some();
    let ours_present = ours_oid.is_some();
    let theirs_present = theirs_oid.is_some();
    let to_text = |bytes: Option<Vec<u8>>| -> Option<String> {
        bytes.and_then(|bytes| String::from_utf8(bytes).ok())
    };
    let base_text = to_text(base_bytes);
    let ours_text = to_text(ours_bytes);
    let theirs_text = to_text(theirs_bytes);

    // 该有内容的 stage 解不出 UTF-8，就按二进制处理，避免前端拿到半个字符
    let invalid_utf8 = (base_present && base_text.is_none())
        || (ours_present && ours_text.is_none())
        || (theirs_present && theirs_text.is_none());
    if invalid_utf8 {
        return Ok(ConflictFile {
            path: path.to_string(),
            is_binary: true,
            ours_total: 0,
            theirs_total: 0,
            base_total: 0,
            trailing_newline: true,
            truncated: false,
            ours_label,
            theirs_label,
            chunks: Vec::new(),
        });
    }

    let (base_lines, _) = split_lines(base_text.as_deref().unwrap_or(""));
    let (ours_lines, ours_trailing) = split_lines(ours_text.as_deref().unwrap_or(""));
    let (theirs_lines, theirs_trailing) = split_lines(theirs_text.as_deref().unwrap_or(""));

    if base_lines.len() > MAX_ALIGN_LINES
        || ours_lines.len() > MAX_ALIGN_LINES
        || theirs_lines.len() > MAX_ALIGN_LINES
    {
        return Ok(ConflictFile {
            path: path.to_string(),
            is_binary: false,
            ours_total: ours_lines.len() as u32,
            theirs_total: theirs_lines.len() as u32,
            base_total: base_lines.len() as u32,
            trailing_newline: ours_trailing,
            truncated: true,
            ours_label,
            theirs_label,
            chunks: Vec::new(),
        });
    }

    let chunks = build_chunks(&base_lines, &ours_lines, &theirs_lines);

    Ok(ConflictFile {
        path: path.to_string(),
        is_binary: false,
        ours_total: ours_lines.len() as u32,
        theirs_total: theirs_lines.len() as u32,
        base_total: base_lines.len() as u32,
        trailing_newline: ours_trailing || theirs_trailing,
        truncated: false,
        ours_label,
        theirs_label,
        chunks,
    })
}

/// 把界面拼好的结果写回工作区并 `git add`，冲突条目随之消失。
pub fn save_resolution(worktree_path: &str, path: &str, content: &str) -> AppResult<()> {
    let relative = Path::new(path);
    if relative.is_absolute()
        || relative
            .components()
            .any(|component| matches!(component, std::path::Component::ParentDir))
    {
        return Err(AppError::new(
            "INVALID_ARGUMENT",
            "只能写入工作区内的相对路径",
        ));
    }

    let root = Path::new(worktree_path);
    let target = root.join(relative);
    if let Some(parent) = target.parent() {
        std::fs::create_dir_all(parent)?;
    }
    std::fs::write(&target, content)?;
    cli::run(root, &["add", "--", path])?;
    Ok(())
}

/// 整文件采用一方：checkout 出该 stage 再 add，二进制文件也适用。
pub fn resolve_side(worktree_path: &str, path: &str, side: &str) -> AppResult<()> {
    let flag = match side {
        "ours" => "--ours",
        "theirs" => "--theirs",
        _ => {
            return Err(AppError::new(
                "INVALID_ARGUMENT",
                "side 只能是 ours 或 theirs",
            ))
        }
    };
    let root = Path::new(worktree_path);
    cli::run(root, &["checkout", flag, "--", path])?;
    cli::run(root, &["add", "--", path])?;
    Ok(())
}
