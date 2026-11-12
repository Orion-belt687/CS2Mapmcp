import assert from 'node:assert/strict';
import { cp, mkdir, mkdtemp, writeFile, readFile } from 'node:fs/promises';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { loadConfig, workspace } from '../src/mcp-server/config.js';
import { inspectResource } from '../src/mcp-server/resource-declarations.js';

const original = (await loadConfig()).projects.find(p => p.projectId === 'mg_hachimi')!;
const run = await mkdtemp(path.join(workspace, '.local/p3/bindings-extended-'));
for (const dir of ['src', 'models', 'scripts/vscripts']) await mkdir(path.join(run, dir), { recursive: true });
await cp(path.join(workspace, 'tests/fixtures/bindings-map.vmap'), path.join(run, 'map.vmap'));
const header = (format: string) => `<!-- kv3 encoding:text:version{e21c7f3c-8a33-41c5-9977-a76d3a32aa0d} format:${format} -->\n`;
const pulseHeader = header('generic:version{7412167c-06e9-4698-aff2-e63eb59037e7}');
// Synthetic instructions follow the exact fields in the inspected local Pulse source.
const cells = ['Match', 'Missing', 'Duplicate', 'State'].flatMap((name, i) => [
  `{ _class="CPulseCell_Inflow_Method" m_bIsPublic=true m_MethodName="${name}" m_EntryChunk=${i} }`,
  `{ _class="CPulseCell_Step_SetAnimGraphParam" m_ParamName="${['Progress', 'Absent', 'Duplicate', 'Progress'][i]}" }`
]);
const bindings = Array.from({ length: 4 }, (_, i) => [
  `{ m_FuncName="CPulseServerFuncs::FindEntity" m_RegisterMap={ m_Inparams={entityName=1} m_Outparams={retval=3} } }`,
  `{ m_FuncName="CPulseCell_Step_SetAnimGraphParam::Run" m_nCellIndex=${i * 2 + 1} m_RegisterMap={ m_Inparams={hEntity=3} } }`
]).flat();
const chunks = Array.from({ length: 4 }, (_, i) => `{m_Instructions=[
  {m_nCode="${i === 3 ? 'GET_VAR' : 'GET_CONST'}" m_nVar=0 m_nConstIdx=0 m_nReg0=1}
  {m_nCode="LIBRARY_INVOKE" m_nInvokeBindingIndex=${i * 2}}
  {m_nCode="CELL_INVOKE" m_nInvokeBindingIndex=${i * 2 + 1}}
  {m_nCode="RETURN_VOID"}
]}`);
const pulsePath = path.join(run, 'scripts/vscripts/maodie_animgraph_control.vpulse');
await writeFile(pulsePath, pulseHeader + `{m_Cells=[${cells.join(',')}] m_InvokeBindings=[${bindings.join(',')}]
  m_Chunks=[${chunks.join(',')}] m_Constants=[{m_Type="PVAL_STRING" m_Value="hachimi_monitor"}] m_Vars=[{m_Name="TargetName"}]}`);
await writeFile(path.join(run, 'models/song_monitor_01.vmdl'), header('modeldoc40:version{da0ab1f8-9722-4910-94b8-10b6a08c0934}') +
  '{rootNode={_class="RootNode" anim_graph_name="models/test.vanmgrph" children=[{_class="MaterialGroup" name="0" remaps=[]}]}}');
const animation = path.join(run, 'models/test.vanmgrph');
await writeFile(animation, header('animgraph19:version{0adb35b7-2585-4302-8d05-e2825b4518ac}') +
  '{m_localParameters=[{_class="CFloatAnimParameter" m_name="Progress"},{_class="CFloatAnimParameter" m_name="Duplicate"},{_class="CFloatAnimParameter" m_name="Duplicate"}]}');
await writeFile(path.join(run, 'tsconfig.json'), '{"compilerOptions":{"module":"esnext","moduleResolution":"bundler"},"include":["src/**/*.ts"]}');
const source = `import { Instance as API } from "cs_script/point_script";
API.OnScriptInput("HachimiGreenNumPlus", () => {});
API.OnScriptInput("DuplicateInput", () => {});
API.OnScriptInput("DuplicateInput", () => {});
API.EntFireAtName({name:"pulseent",input:"Match"});
API.EntFireAtName({name:"pulseent",input:"Missing"});
API.EntFireAtName({name:"pulseent",input:"Duplicate"});
API.EntFireAtName({name:"pulseent",input:"State"});
const targetName="hachimi_monitor"; const handle=API.FindEntityByName(targetName);
API.EntFireAtTarget({target:handle!, input:"SetMaterialGroup", value:"0"});
let mutableName="hachimi_monitor"; const unknown=API.FindEntityByName(mutableName);
API.EntFireAtTarget({target:unknown!, input:"SetMaterialGroup", value:"0"});
const fake={EntFireAtName(_:unknown){}}; fake.EntFireAtName({name:"pulseent",input:"Match"});
API.EntFireAtName({name:"missing_for_test",input:"Match"});
throw new Error("MUST_NOT_EXECUTE");`;
await writeFile(path.join(run, 'src/main.ts'), source);
const configFile = path.join(run, 'config.json');
await writeFile(configFile, JSON.stringify({ configVersion: 1, projects: [{ projectId: 'test', rootPath: run,
  maps: [{ mapId: 'main', path: 'map.vmap' }], scripts: { apiDirectory: original.scripts!.apiDirectory, files: [],
    projects: [{ scriptProjectId: 'main', sourceRoot: 'src', entry: 'src/main.ts', tsconfigPath: 'tsconfig.json' }] },
  analysisProfiles: [{ profileId: 'main', mapId: 'main', scriptProjectId: 'main', scriptEntityName: 'scriptent', scriptAsset: 'maps/scripts/main.vjs', resourceRoot: '.',
    resources: [{ resourceId: 'model', path: 'models/song_monitor_01.vmdl' }] }] }] }));
const client = new Client({ name: 'p3d-extended', version: '1' });
const transport = new StdioClientTransport({ command: process.execPath, args: [path.join(workspace, '.local/dist/src/mcp-server/server.js')],
  env: { ...process.env as Record<string, string>, CS2_MCP_CONFIG: configFile }, stderr: 'pipe' });
let calls = 0;
async function call(args: object) {
  calls++; return client.callTool({ name: 'script_check_bindings', arguments: { projectId: 'test', profileId: 'main', ...args } });
}
try {
  await client.connect(transport);
  const response = await call({ limit: 100 }); assert.ok(!response.isError, JSON.stringify(response));
  const r = response.structuredContent as any;
  assert.ok(r.items.some((x: any) => x.rule === 'script_input' && x.resolution === 'resolved'));
  assert.ok(r.items.some((x: any) => x.rule === 'script_input' && x.resolution === 'ambiguous'));
  for (const resolution of ['ambiguous', 'not_found_in_scope', 'unresolved'])
    assert.ok(r.items.some((x: any) => x.rule === 'saved_io' && x.resolution === resolution), resolution);
  for (const resolution of ['resolved', 'not_found_in_scope', 'ambiguous', 'unresolved'])
    assert.ok(r.items.some((x: any) => x.rule === 'animation_parameter' && x.resolution === resolution), resolution + JSON.stringify(r));
  assert.ok(r.items.some((x: any) => x.rule === 'material_group' && x.resolution === 'resolved' && x.call.method === 'EntFireAtTarget'));
  assert.ok(r.items.some((x: any) => x.rule === 'script_call' && x.call.confirmedApi === false && x.resolution === 'unresolved'));
  assert.ok(r.items.some((x: any) => x.rule === 'script_target' && x.resolution === 'not_found_in_scope'));
  const first = await call({ limit: 1 }); assert.ok(!first.isError);
  const cursor = (first.structuredContent as any).nextCursor; assert.ok(cursor);
  await writeFile(animation, (await readFile(animation, 'utf8')) + '\n// resource changed');
  const stale = await call({ limit: 1, cursor });
  assert.equal(stale.isError, true); assert.equal((stale.structuredContent as any).code, 'INVALID_CURSOR');
  await assert.rejects(inspectResource(run, '.', '../escape.vmdl'), (e: any) => e.code === 'PATH_NOT_ALLOWED');
  assert.equal((await inspectResource(run, '.', 'models/external.vmdl')).resolution, 'external_unverified');
  await writeFile(path.join(run, 'bad.vmdl'), Buffer.from([0xff]));
  assert.equal((await inspectResource(run, '.', 'bad.vmdl')).resolution, 'unsupported_format');
  await writeFile(path.join(run, 'bad.vmdl'), header('future:version{unknown}') + '{}');
  assert.equal((await inspectResource(run, '.', 'bad.vmdl')).resolution, 'unsupported_format');
  assert.equal(await readFile(path.join(run, 'src/main.ts'), 'utf8'), source);
  await writeFile(path.join(run, 'report.json'), JSON.stringify({ calls, result: r }, null, 2));
  console.log(JSON.stringify({ status: 'passed', calls, report: path.join(run, 'report.json') }));
} finally { await client.close(); }
