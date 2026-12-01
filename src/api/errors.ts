import type { AppErrorPayload } from './types';

/**
 * 把 invoke 抛出的任意异常压平成统一结构。
 *
 * Tauri 的 Command 返回 `Result<T, AppError>` 时，前端 catch 到的是 AppError 的
 * JSON 反序列化结果；但如果命令本身 panic 或被 IPC 层拒绝，拿到的会是一个字符串。
 * 两种情况都要能转成可读文案，避免把 "[object Object]" 弹给用户。
 */
export function normalizeError(error: unknown): AppErrorPayload {
  if (typeof error === 'string') {
    return { code: 'IPC_ERROR', message: error };
  }

  if (error && typeof error === 'object') {
    const candidate = error as Record<string, unknown>;
    const message =
      typeof candidate.message === 'string'
        ? candidate.message
        : typeof candidate.error === 'string'
          ? candidate.error
          : '发生未知错误，请查看开发者控制台。';

    return {
      code: typeof candidate.code === 'string' ? candidate.code : 'UNKNOWN',
      message,
      detail: typeof candidate.detail === 'string' ? candidate.detail : undefined,
    };
  }

  return { code: 'UNKNOWN', message: '发生未知错误，请查看开发者控制台。' };
}

/** 拼出用于 notification.description 的完整文案（含 CLI 细节）。 */
export function formatErrorDetail(payload: AppErrorPayload): string {
  return payload.detail ? `${payload.message}\n${payload.detail}` : payload.message;
}

/**
 * 少数后端错误码需要前端按当前语言重新表述（后端只给中文兜底文案）。
 * 没有映射时回落到后端 message，保持「绝不吞掉 Git 提示」的原则。
 */
const CODE_KEYS: Record<string, string> = {
  REMOTE_OUT_OF_DATE: 'error.remoteOutOfDate',
  NO_UPSTREAM: 'error.noUpstream',
  DIRTY_WORKTREE: 'error.dirtyWorktree',
};

export function errorText(
  payload: AppErrorPayload,
  t: (key: string, vars?: Record<string, string | number>) => string,
): string {
  const key = CODE_KEYS[payload.code];
  return key ? t(key) : payload.message;
}
