import { batchCreateInput, batchWriteInput, candidateCheckInput, createBatch, writeBatch, checkCandidates } from '../candidate-workflows.js';
import type { Config } from '../config.js';
import { createTextCandidate, writeTextSource } from '../text-candidates.js';
import { readRegisteredText } from '../text-files.js';
import { textReadInput, textCandidateInput, textCommitInput, textRestoreInput } from '../text-schemas.js';
import type { RegisterTool } from './register-tool.js';

export function registerTextTools(register: RegisterTool, config: Config) {
  register('text_read', '读登记文本、字节快照、编码及换行。分页须沿用首次快照，拒绝任意路径。', textReadInput, input => readRegisteredText(config, input));

  register('text_create_candidate', '仅生成文本候选和 Git 差异，不改源文件。已有文件传快照与 edits，空文件也可用 content；新增登记文件传 snapshotId=absent 和 content。', textCandidateInput, input => createTextCandidate(config, input), { readOnlyHint: false, idempotentHint: false });

  register('text_commit_candidate', '仅按用户要求备份并写回已审查文本，须启用 textWritesEnabled、关闭编辑器并匹配原快照及候选哈希。Git 提交另需授权。', textCommitInput, input => writeTextSource(config, 'commit', input), { readOnlyHint: false, destructiveHint: true });

  register('text_restore_backup', '恢复原字节，先备份并拒绝覆盖后续编辑。须用户要求恢复且编辑器已关闭。', textRestoreInput, input => writeTextSource(config, 'restore', input), { readOnlyHint: false, destructiveHint: true });

  register('text_create_batch', '按原快照为 2–16 个登记文本生成批次清单及可独立审阅的候选，不改源文件。', batchCreateInput, input => createBatch(config, input), { readOnlyHint: false, idempotentHint: false });

  register('text_check_candidates', '在登记入口及依赖中静态检查 TS/JS 候选，返回输入哈希及各阶段状态，不写回。', candidateCheckInput, input => checkCandidates(config, input));

  register('text_commit_batch', '须用户要求应用已审查批次、启用文本写入且编辑器关闭。全部预检后备份，逐项排他写入并记录中断，多文件不保证原子性。', batchWriteInput, input => writeBatch(config, 'commit', input), { readOnlyHint: false, destructiveHint: true });

  register('text_restore_batch', '用户授权并关闭编辑器后备份并整批还原原字节或撤销新增。任一成员后续改动即拒绝。', batchWriteInput, input => writeBatch(config, 'restore', input), { readOnlyHint: false, destructiveHint: true });

  register('text_recover_batch', '用户核对中断后显式恢复整批基准，保留备份和日志。只接受原始或候选哈希，其他内容整批拒绝。', batchWriteInput, input => writeBatch(config, 'recover', input), { readOnlyHint: false, destructiveHint: true });
}
