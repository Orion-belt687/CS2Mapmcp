import { batchCreateInput, batchWriteInput, candidateCheckInput, createBatch, writeBatch, checkCandidates } from '../candidate-workflows.js';
import type { Config } from '../config.js';
import { createTextCandidate, writeTextSource } from '../text-candidates.js';
import { readRegisteredText } from '../text-files.js';
import { textReadInput, textCandidateInput, textCommitInput, textRestoreInput } from '../text-schemas.js';
import type { RegisterTool } from './register-tool.js';

export function registerTextTools(register: RegisterTool, config: Config) {
  register('text_read', '只读获取登记文本的内容、原始字节快照和编码/换行；后续分页必须绑定首次快照，不接受任意路径。', textReadInput, input => readRegisteredText(config, input));

  register('text_create_candidate', '已有文件传快照和 edits，空文本也可传其快照和 content；新增登记路径传 snapshotId=absent 和 content；只在 .local/p2/text 生成单文件候选与 Git 差异，不改源文件。', textCandidateInput, input => createTextCandidate(config, input), { readOnlyHint: false, idempotentHint: false });

  register('text_commit_candidate', '将已审查的单文件文本候选写入登记目标，先备份；要求 textWritesEnabled、原快照与候选哈希一致、编辑器已关闭。仅在用户要求应用该候选时调用，不代表批准 Git 提交。', textCommitInput, input => writeTextSource(config, 'commit', input), { readOnlyHint: false, destructiveHint: true });

  register('text_restore_backup', '恢复指定文本候选提交前的字节，先备份当前文件；源文件有后续编辑则拒绝。仅在用户要求恢复且编辑器已关闭时调用。', textRestoreInput, input => writeTextSource(config, 'restore', input), { readOnlyHint: false, destructiveHint: true });

  register('text_create_batch', '为 2–16 个已登记文本文件生成独立候选和批次清单，不改源文件；每个文件都绑定原快照，返回成员审阅计划。', batchCreateInput, input => createBatch(config, input), { readOnlyHint: false, idempotentHint: false });

  register('text_check_candidates', '在 P3 登记入口闭包中静态检查指定 TS/JS 候选的内存覆盖，不写回源文件；返回有效输入哈希与静态/构建/游戏分层状态。', candidateCheckInput, input => checkCandidates(config, input));

  register('text_commit_batch', '仅在用户要求应用已审查批次、编辑器已关闭且启用文本写入时调用；全部预检后备份已有成员，逐项排他创建或替换，持久记录中断。不保证多文件 OS 原子可见性。', batchWriteInput, input => writeBatch(config, 'commit', input), { readOnlyHint: false, destructiveHint: true });

  register('text_restore_batch', '整批恢复提交前的字节或路径不存在状态；任何成员存在后续修改均拒绝。要求编辑器关闭，保存恢复前备份。', batchWriteInput, input => writeBatch(config, 'restore', input), { readOnlyHint: false, destructiveHint: true });

  register('text_recover_batch', '用户核对中断后显式恢复整批基准；只接受仍为原始或候选哈希的成员，遇到第三种内容整批拒绝，保留备份与日志。', batchWriteInput, input => writeBatch(config, 'recover', input), { readOnlyHint: false, destructiveHint: true });
}
