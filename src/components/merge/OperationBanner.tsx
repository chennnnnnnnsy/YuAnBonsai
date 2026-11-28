import { App, Button, Popconfirm, Tag } from 'antd';
import { formatErrorDetail } from '@/api/errors';
import { useOperationStore } from '@/stores/useOperationStore';
import type { SyncOutcome } from '@/api/types';

/**
 * 合并 / 变基进行中的状态横幅。
 *
 * 它只负责「展示 + 三个出口」：继续、跳过（仅变基）、中止。冲突本身在文件状态视图里解决，
 * 这里负责把「还有几个冲突没解决」这件事说清楚，并保证 canContinue 由 Rust 侧判定，
 * 前端不再自行推测 git 允不允许继续。
 */
export function OperationBanner() {
  const { message } = App.useApp();
  const state = useOperationStore((store) => store.state);
  const busy = useOperationStore((store) => store.busy);
  const continueOp = useOperationStore((store) => store.continueOp);
  const abortOp = useOperationStore((store) => store.abortOp);
  const skipOp = useOperationStore((store) => store.skipOp);

  if (!state?.inProgress) return null;

  const conflicts = state.conflicted.length;
  const isRebase = state.kind === 'rebase';
  const title = isRebase ? '正在变基' : '正在合并';

  const run = async (
    action: () => Promise<SyncOutcome | null>,
    doneText: string,
    conflictText: string,
  ) => {
    const outcome = await action();
    if (!outcome) {
      const failure = useOperationStore.getState().error;
      message.error(failure ? formatErrorDetail(failure) : '操作失败');
      return;
    }
    if (outcome.status === 'clean') {
      message.success(doneText);
    } else {
      message.info(conflictText);
    }
  };

  return (
    <div className={`operation-banner operation-banner--${isRebase ? 'rebase' : 'merge'}`}>
      <span className="operation-banner__dot" aria-hidden />
      <div className="operation-banner__text">
        <div className="operation-banner__title">
          {title}
          {state.upstream ? (
            <span className="operation-banner__upstream"> · {state.upstream}</span>
          ) : null}
          {state.progress ? (
            <Tag bordered={false} className="operation-banner__tag">
              {state.progress}
            </Tag>
          ) : null}
        </div>
        <div className="operation-banner__hint">
          {conflicts > 0
            ? `${conflicts} 个文件冲突待解决 —— 在「文件状态」里逐个选中，用三栏合并挑选保留的行`
            : '冲突已全部解决，继续即可完成这次操作'}
        </div>
      </div>

      <div className="operation-banner__actions">
        <Button
          type="primary"
          size="small"
          loading={busy === 'continue'}
          disabled={!state.canContinue}
          title={state.canContinue ? undefined : '还有冲突未解决'}
          onClick={() =>
            void run(
              continueOp,
              isRebase ? '变基已完成' : '合并已完成',
              '还有冲突需要解决，已停在当前提交',
            )
          }
        >
          继续
        </Button>
        {state.canSkip && (
          <Button
            size="small"
            loading={busy === 'skip'}
            onClick={() =>
              void run(skipOp, '已跳过当前提交', '跳过之后仍有冲突，请继续解决')
            }
          >
            跳过
          </Button>
        )}
        <Popconfirm
          title="中止这次操作？"
          description={
            isRebase
              ? '当前分支会回到变基前的状态，已解决的冲突会丢失。'
              : '工作区会回到合并前，已解决的冲突会丢失。'
          }
          okText="中止"
          okButtonProps={{ danger: true }}
          cancelText="取消"
          onConfirm={() =>
            void run(abortOp, '已中止并回到操作前的状态', '仍有冲突未解决')
          }
        >
          <Button size="small" danger loading={busy === 'abort'}>
            中止
          </Button>
        </Popconfirm>
      </div>
    </div>
  );
}
