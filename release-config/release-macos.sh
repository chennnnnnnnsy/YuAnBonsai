#!/usr/bin/env bash
#
# 一键发布 macOS 安装包：构建 x64 + arm64 两个 DMG，校验产物，上传到 GitHub Release。
#
# 用法：
#   release-config/release-macos.sh                 # 用最近一个 tag（如 v0.1.0）
#   release-config/release-macos.sh v0.2.0          # 指定 tag
#   release-config/release-macos.sh --skip-upload   # 只构建 + 校验，不上传
#   release-config/release-macos.sh --targets x64   # 只构建 Intel 包（arm64 / both 可选）
#
# 前提：pnpm、Rust（rustup）、gh 已登录（gh auth status 通过）、对应 tag 的 Release 已存在。
#
set -euo pipefail

SELF="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/$(basename "${BASH_SOURCE[0]}")"
ROOT="$(cd "$(dirname "$SELF")/../.." && pwd)"
cd "$ROOT"

log()  { printf '%s\n' "$*" >&2; }
fail() { printf '✗ %s\n' "$*" >&2; exit 1; }

# ---------- 参数 ----------
TAG=""
SKIP_UPLOAD=0
TARGETS="both"

while [[ $# -gt 0 ]]; do
  case "$1" in
    --skip-upload) SKIP_UPLOAD=1; shift ;;
    --targets)
      TARGETS="${2:-}"
      [[ "$TARGETS" =~ ^(both|x64|arm64)$ ]] || fail "--targets 只能是 both / x64 / arm64"
      shift 2 ;;
    -h|--help) sed -n '2,12p' "$SELF" | sed 's/^# \{0,1\}//'; exit 0 ;;
    -*) fail "未知参数：$1" ;;
    *) TAG="$1"; shift ;;
  esac
done

[[ -n "$TAG" ]] || TAG="$(git describe --tags --abbrev=0 2>/dev/null || true)"
[[ -n "$TAG" ]] || fail "找不到 tag，请显式传入，例如：release-config/release-macos.sh v0.1.0"

VERSION="$(python3 -c 'import json;print(json.load(open("package.json"))["version"])')"

log "▶ 仓库：$ROOT"
log "▶ Tag：$TAG   版本：$VERSION   目标：$TARGETS"

# ---------- 前置检查 ----------
command -v pnpm  >/dev/null || fail "需要 pnpm"
command -v cargo >/dev/null || fail "需要 Rust（cargo 不在 PATH）"
command -v rustup >/dev/null || fail "需要 rustup（用于安装交叉编译 target）"

if [[ -n "$(git status --porcelain)" ]]; then
  log "⚠ 工作区有未提交改动：产物将基于当前工作区，而不是 tag 指向的提交。"
fi

if [[ "$SKIP_UPLOAD" == 0 ]]; then
  command -v gh >/dev/null || fail "需要 gh（brew install gh）"
  gh auth status >/dev/null 2>&1 || fail "gh 未登录，请先 gh auth login"
  gh release view "$TAG" >/dev/null 2>&1 \
    || fail "Release $TAG 不存在。先推送 tag 让 CI 建好 Release，或手动 gh release create $TAG。"
fi

# ---------- 校验 DMG ----------
# $1 dmg 路径；$2 期望架构（x64 / aarch64）
verify_dmg() {
  local dmg="$1" expect_arch="$2"
  local mnt
  mnt="$(hdiutil attach "$dmg" -nobrowse -readonly | tail -1 | awk '{print $3}')"
  [[ -d "$mnt" ]] || fail "挂载失败：${dmg}"

  (
    set -e
    trap 'hdiutil detach "$mnt" -quiet >/dev/null 2>&1 || true' EXIT

    local app exec_name binary arch_line ident
    app="$(find "$mnt" -maxdepth 1 -name '*.app' | head -1)"
    [[ -n "$app" ]] || fail "DMG 里没有 .app"

    exec_name="$(plutil -extract CFBundleExecutable raw "$app/Contents/Info.plist")"
    binary="$app/Contents/MacOS/$exec_name"
    [[ -x "$binary" ]] || fail "找不到可执行文件：${binary}"

    arch_line="$(file "$binary")"
    if [[ "$expect_arch" == "x64" ]]; then
      [[ "$arch_line" == *x86_64* ]] || fail "架构不符（期望 x86_64）：$arch_line"
      log "  ✓ 架构 x86_64"
    else
      [[ "$arch_line" == *arm64* ]] || fail "架构不符（期望 arm64）：$arch_line"
      log "  ✓ 架构 arm64"
    fi

    ident="$(codesign -dv "$app" 2>&1 | awk -F= '/^Identifier=/{print $2}')"
    log "  ✓ Bundle Identifier：${ident:-未知}"

    if codesign -dv "$app" 2>&1 | grep -q 'Signature=adhoc'; then
      log "  ⚠ 仅 ad-hoc 签名：首次打开需右键 → 打开，或 xattr -dr com.apple.quarantine"
    fi
  )
}

# ---------- 构建 ----------
# $1 target 三元组；$2 展示名；$3 文件名后缀（x64 / aarch64）
build_one() {
  local target="$1" label="$2" suffix="$3"
  local dmg="src-tauri/target/$target/release/bundle/dmg/YuAnBonsai_${VERSION}_${suffix}.dmg"

  log ""
  log "━━━ 构建 ${label}（${target}）━━━"

  if ! rustup target list --installed | grep -qx "$target"; then
    log "▶ 安装 Rust target：$target"
    rustup target add "$target" >&2
  fi

  pnpm tauri build --target "$target" --bundles dmg,app >&2

  [[ -f "$dmg" ]] || fail "找不到产物：${dmg}"
  log "▶ 校验 DMG：$dmg"
  verify_dmg "$dmg" "$suffix"
  printf '%s\n' "$dmg"
}

DMGS=()
case "$TARGETS" in
  x64)   DMGS+=("$(build_one x86_64-apple-darwin  "macOS Intel" x64)") ;;
  arm64) DMGS+=("$(build_one aarch64-apple-darwin "macOS Apple Silicon" aarch64)") ;;
  both)
    DMGS+=("$(build_one x86_64-apple-darwin  "macOS Intel" x64)")
    DMGS+=("$(build_one aarch64-apple-darwin "macOS Apple Silicon" aarch64)")
    ;;
esac

log ""
log "━━━ 产物 ━━━"
for d in "${DMGS[@]}"; do
  log "$(printf '  %s  (%s)' "$d" "$(du -h "$d" | cut -f1)")"
done

# ---------- 上传 ----------
if [[ "$SKIP_UPLOAD" == 1 ]]; then
  log ""
  log "✓ 已跳过上传。手动上传："
  log "  gh release upload $TAG ${DMGS[*]} --clobber"
  exit 0
fi

log ""
log "━━━ 上传到 Release $TAG ━━━"
gh release upload "$TAG" "${DMGS[@]}" --clobber >&2

log ""
log "✓ 完成。当前资产："
gh release view "$TAG" --json assets --jq '.assets[] | "  \(.name)\t\(.size)"' >&2
