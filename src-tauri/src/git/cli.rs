use std::io::Write;
use std::path::Path;
use std::process::{Command, Output, Stdio};

use crate::error::{AppError, AppResult};

/// 构造系统 Git 调用，统一固定环境变量。
///
/// 技术方案 2「读写分离」：写操作与 worktree 操作必须走系统 Git，保证行为与终端一致。
/// 参数以数组传入而不做 shell 拼接，避免路径中的空格 / 引号引发注入或解析问题。
/// `LC_ALL=C` 让 stderr 固定为英文，错误码映射才不会受系统语言影响；
/// `GIT_TERMINAL_PROMPT=0` 让缺少凭据时立刻失败，而不是把应用挂在一个看不见的密码提示上。
fn git_command(cwd: &Path) -> Command {
    let mut command = Command::new("git");
    command
        .env("LC_ALL", "C")
        .env("LANG", "C")
        .env("GIT_TERMINAL_PROMPT", "0")
        // merge --continue / rebase --continue 默认会拉起编辑器；GUI 里没有终端，
        // 不固定 GIT_EDITOR 就会把 IPC 调用永久挂住。
        .env("GIT_EDITOR", "true")
        .arg("-C")
        .arg(cwd);
    command
}

fn finish(output: Output, args: &[&str]) -> AppResult<String> {
    if !output.status.success() {
        // 注意：git commit 的 "nothing to commit" 这类提示走的是 stdout 而不是 stderr，
        // 所以失败时两路都要看，否则会把有用的原因丢掉
        let stderr = String::from_utf8_lossy(&output.stderr).into_owned();
        let stdout = String::from_utf8_lossy(&output.stdout).into_owned();
        let combined = format!("{stderr}\n{stdout}");
        let message = combined
            .lines()
            .map(str::trim)
            .find(|line| !line.is_empty())
            .unwrap_or("Git 命令执行失败")
            .to_string();
        let detail = format!("git {}\n{}", args.join(" "), combined.trim());

        return Err(AppError::new("GIT_CLI_FAILED", message).with_detail(detail));
    }

    Ok(String::from_utf8_lossy(&output.stdout).into_owned())
}

/// 执行一条 Git 命令，返回 stdout。
pub fn run(cwd: &Path, args: &[&str]) -> AppResult<String> {
    let output = git_command(cwd).args(args).output().map_err(|error| {
        AppError::new("GIT_CLI_UNAVAILABLE", format!("无法启动系统 Git：{error}"))
            .with_detail("请确认 git 已安装，并且位于 PATH 中")
    })?;

    finish(output, args)
}

/// 执行一条 Git 命令，并把 `stdin_data` 写进标准输入。
///
/// 提交信息用 `git commit -F -` 从 stdin 读取，避免多行信息或超长信息被参数长度限制截断。
pub fn run_with_stdin(cwd: &Path, args: &[&str], stdin_data: &str) -> AppResult<String> {
    let mut child = git_command(cwd)
        .args(args)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|error| {
            AppError::new("GIT_CLI_UNAVAILABLE", format!("无法启动系统 Git：{error}"))
                .with_detail("请确认 git 已安装，并且位于 PATH 中")
        })?;

    if let Some(mut stdin) = child.stdin.take() {
        stdin.write_all(stdin_data.as_bytes()).map_err(|error| {
            AppError::new("GIT_CLI_FAILED", format!("无法写入 Git 标准输入：{error}"))
        })?;
    }

    let output = child.wait_with_output().map_err(|error| {
        AppError::new("GIT_CLI_FAILED", format!("Git 命令执行失败：{error}"))
    })?;

    finish(output, args)
}
