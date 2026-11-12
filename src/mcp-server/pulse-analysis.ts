import { AppError } from './schemas.js';

// Only straight-line, known Pulse instructions are interpreted. This tracks names,
// not engine execution; mutable graph variables never acquire a guessed value.
export type AnimationUse = { entry: string; parameter: string; targetName: string | null;
  targetVariable: string | null; resolution: string; evidence: { file: string; line: number; kind: string } };
export function pulseAnimationUses(root: any, file: string, line: (node: object) => number): AnimationUse[] {
  const result: AnimationUse[] = [];
  const cells = root.m_Cells, chunks = root.m_Chunks, bindings = root.m_InvokeBindings;
  if (!Array.isArray(cells) || !Array.isArray(chunks) || !Array.isArray(bindings)) return result;
  for (const entry of cells.filter((n: any) => n?._class === 'CPulseCell_Inflow_Method' && n.m_bIsPublic === true && n.m_MethodName)) {
    const chunk = chunks[entry.m_EntryChunk];
    if (!Array.isArray(chunk?.m_Instructions)) continue;
    type Value = { literal?: string; variable?: string };
    const registers = new Map<number, Value>();
    const uses: { node: any; target: Value }[] = [];
    let supported = true;
    const read = (i: unknown): Value => typeof i === 'number' ? registers.get(i) ?? {} : {};
    for (const instruction of chunk.m_Instructions) {
      const op = instruction?.m_nCode;
      if (op === 'GET_CONST') {
        const c = root.m_Constants?.[instruction.m_nConstIdx];
        registers.set(instruction.m_nReg0, typeof c?.m_Value === 'string' ? { literal: c.m_Value } : {});
      } else if (op === 'GET_VAR') {
        const v = root.m_Vars?.[instruction.m_nVar];
        registers.set(instruction.m_nReg0, typeof v?.m_Name === 'string' ? { variable: v.m_Name } : {});
      } else if (op === 'LIBRARY_INVOKE' || op === 'CELL_INVOKE') {
        const b = bindings[instruction.m_nInvokeBindingIndex];
        const input = b?.m_RegisterMap?.m_Inparams, output = b?.m_RegisterMap?.m_Outparams;
        const fn = b?.m_FuncName;
        if (op === 'LIBRARY_INVOKE' && fn === 'CPulseServerFuncs::FindEntity') registers.set(output?.retval, read(input?.entityName));
        else if (op === 'LIBRARY_INVOKE' && fn === 'CPulseServerFuncs::StringToEntityName') registers.set(output?.retval, read(input?.pStr));
        else if (op === 'CELL_INVOKE' && fn === 'CPulseCell_Step_SetAnimGraphParam::Run') {
          const node = cells[b.m_nCellIndex];
          if (node?._class !== 'CPulseCell_Step_SetAnimGraphParam' || typeof node.m_ParamName !== 'string') { supported = false; break; }
          uses.push({ node, target: read(input?.hEntity) });
        } else { supported = false; break; }
      } else if (op === 'CONVERT_VALUE') registers.set(instruction.m_nReg0, {});
      else if (op === 'SET_VAR') { /* no cross-entry state inference */ }
      else if (op === 'RETURN_VOID') break;
      else { supported = false; break; }
    }
    // Unsupported branches must not retain a seemingly resolved prefix.
    const invoked = supported ? uses : chunk.m_Instructions.flatMap((i: any) => {
      const b = bindings[i?.m_nInvokeBindingIndex], node = cells[b?.m_nCellIndex];
      return i?.m_nCode === 'CELL_INVOKE' && node?._class === 'CPulseCell_Step_SetAnimGraphParam' ? [{ node, target: {} as Value }] : [];
    });
    for (const use of invoked) {
      if (result.length >= 1000) throw new AppError('RESOURCE_OUTPUT_LIMIT', 'Pulse 动画关联超过 1000 项。');
      result.push({ entry: entry.m_MethodName, parameter: use.node.m_ParamName,
      targetName: supported ? use.target.literal || null : null, targetVariable: supported ? use.target.variable ?? null : null,
      resolution: supported && use.target.literal ? 'resolved' : 'unresolved',
      evidence: { file, line: line(use.node), kind: 'resource_declaration' } });
    }
  }
  return result;
}
