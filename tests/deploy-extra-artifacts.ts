import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { mock } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { loadConfig, workspace } from '../src/mcp-server/config.js';
import { startBuild, statusBuild } from '../src/mcp-server/build-tools.js';
import { previewDeploy, changeDeploy } from '../src/mcp-server/deployment.js';
import { deploymentTarget, extraArtifact } from '../src/mcp-server/map-preset-schemas.js';
import { loadBuild } from '../src/mcp-server/build-storage.js';

const root = await fs.mkdtemp(path.join(workspace, '.local/deploy-extra-'));
const content = path.join(root, 'content'), game = path.join(root, 'game');
await fs.mkdir(path.join(content, 'maps'), { recursive: true }); await fs.mkdir(game);
await fs.copyFile('tests/fixtures/editable.vmap', path.join(content, 'maps/hall.vmap'));
const projectId = path.basename(root), mapId = 'hall';
const map = 'maps/hall.vpk', script = 'maps/scripts/hall.vjs_c', material = 'materials/hall.vmat_c';
const event = 'soundevents/hall.vsndevts_c', sound = 'sounds/hall/test.vsnd_c';
const output: Record<string, Record<string,string>> = { map: { [map]: 'new map', [material]: 'same material' },
  script: { [script]: 'new script' }, assets: { [event]: 'new events', [sound]: 'new sound' } };
await fs.writeFile(path.join(content, 'writer.mjs'), `import fs from 'node:fs'; import path from 'node:path';
const data=${JSON.stringify(output)}; if(process.argv[2]==='map'&&process.argv[4]) data.map={[process.argv[4].replace(/\\.vmap$/,'.vpk')]:'new map'};
for(const [file,text] of Object.entries(data[process.argv[2]])){
 const target=path.join(process.argv[3],file);fs.mkdirSync(path.dirname(target),{recursive:true});fs.writeFileSync(target,text);}`);
const task = (taskId: string, kind: string) => ({ taskId, kind, executable: 'node', enabled: true,
  ...(taskId !== 'assets' ? { mapId } : {}), inputs: ['writer.mjs','maps/hall.vmap'], args: ['writer.mjs',taskId,'{output}'],
  outputDirectory: taskId, artifacts: Object.keys(output[taskId]) });
const target = { mapId, gameAddonRoot: game, mapTaskId: 'map', scriptTaskId: 'script', scriptArtifact: script,
  extraArtifacts: [{ taskId:'map',artifact:material },{ taskId:'assets',artifact:event },{ taskId:'assets',artifact:sound }] };
const configFile = path.join(root, 'projects.json'); process.env.CS2_MCP_CONFIG = configFile;
const bytes = await fs.readFile(path.join(content, 'maps/hall.vmap'));
const templateSnapshot = createHash('sha256').update(bytes).digest('hex').toUpperCase();
await fs.writeFile(configFile,JSON.stringify({ configVersion:1,projects:[{projectId,rootPath:content,sourceWritesEnabled:true,
  maps:[{mapId,path:'maps/hall.vmap'}], deploymentTargets:[target],buildTasks:[task('map','valve_map'),task('script','valve_resource'),task('assets','valve_resource')],
  mapTemplates:[{templateId:'base',mapId,snapshotId:templateSnapshot,description:'Synthetic template'}],
  mapPresets:[{presetId:'shared_assets',templateId:'base',description:'Shared resource registration',gameAddonRoot:game,
    mapBuild:{...task('map','valve_map'),taskId:undefined,mapId:undefined,inputs:['writer.mjs','{mapDirectory}'],
      artifacts:['maps/mcp_created/{mapId}/{mapId}.vpk'],args:['writer.mjs','map','{output}','{mapPath}']},
    extraArtifacts:[{taskId:'assets',artifact:event},{taskId:'assets',artifact:sound}]}],
}] }));
const config = await loadConfig();
async function build(taskId: string) {
  const started = await startBuild(config,{projectId,taskId});
  for(let n=0;n<200;n++) { const result=await statusBuild(config,{projectId,buildId:started.buildId});
    if(result.state==='succeeded')return started.buildId;
    assert.ok(['queued','running'].includes(result.state),JSON.stringify(result));await new Promise(r=>setTimeout(r,50)); }
  throw Error('Build timed out');
}
const mapBuildId=await build('map'),scriptBuildId=await build('script'),assetBuildId=await build('assets');
const input={projectId,mapId,mapBuildId,scriptBuildId,extraBuilds:[{taskId:'assets',buildId:assetBuildId}]};
for(const [file,text] of [[map,'old map'],[material,'same material'],[event,'old events']]) {
  await fs.mkdir(path.dirname(path.join(game,file)),{recursive:true});await fs.writeFile(path.join(game,file),text);
}
for(const extraBuilds of [undefined, [{taskId:'assets',buildId:mapBuildId}],
  [{taskId:'unknown',buildId:assetBuildId}], [{taskId:'map',buildId:mapBuildId}],
  [{taskId:'assets',buildId:assetBuildId},{taskId:'assets',buildId:assetBuildId}]])
  await assert.rejects(previewDeploy(config,{...input,extraBuilds}),{code:'DEPLOY_BUILD_MISMATCH'});
for(const artifact of ['../x.vsnd_c','/sounds/x.vsnd_c','sounds\\x.vsnd_c','config/secrets.json','sounds//x.vsnd_c'])
  assert.equal(extraArtifact.safeParse({taskId:'assets',artifact}).success,false,artifact);
assert.equal(deploymentTarget.safeParse({...target,extraArtifacts:Array.from({length:31},()=>({taskId:'assets',artifact:event}))}).success,false);
const duplicate=structuredClone(config);duplicate.projects[0].deploymentTargets![0].extraArtifacts!.push({taskId:'map',artifact:map});
await assert.rejects(previewDeploy(duplicate,input),{code:'DEPLOY_PATH_INVALID'});
const missing=structuredClone(config);missing.projects[0].buildTasks.find(t=>t.taskId==='assets')!.artifacts.push('sounds/missing.vsnd_c');
missing.projects[0].deploymentTargets![0].extraArtifacts!.push({taskId:'assets',artifact:'sounds/missing.vsnd_c'});
await assert.rejects(previewDeploy(missing,input),{code:'DEPLOY_ARTIFACT_MISSING'});

let client:Client|undefined,calls=0;
async function connect(){if(client)await client.close();client=new Client({name:'extra-deploy',version:'1'});
 await client.connect(new StdioClientTransport({command:process.execPath,args:['.local/dist/src/mcp-server/server.js'],env:{...process.env,CS2_MCP_CONFIG:configFile},stderr:'pipe'}));}
async function call(name:string,args:Record<string,unknown>){calls++;const response=await client!.callTool({name,arguments:args});assert.ok(!response.isError,JSON.stringify(response));return response.structuredContent as any;}
await connect();
try {
  const preview=await call('deploy_preview',input);
  assert.equal(preview.items.length,5);assert.deepEqual(preview.items.map((i:any)=>i.action),['replace','create','reuse','replace','create']);
  assert.deepEqual(preview.runtime.soundEventBanks,['soundevents/hall.vsndevts']);
  assert.equal(preview.runtime.status,'not_verified');assert.equal(preview.runtime.automaticReloadPerformed,false);
  assert.match(preview.runtime.manualSteps.join('\n'),/Recompile \/ Full.*Reload/);
  const originalLink=fs.link, failureTarget=path.join(game,sound);
  const failure=mock.method(fs,'link',async(from:any,to:any)=>{
    if(to===failureTarget)throw Error('simulated fifth-item failure');return originalLink(from,to);
  });
  try {
    const partial=await changeDeploy(config,'apply',{deploymentId:preview.deploymentId});
    assert.equal(partial.readyToLoad,false);assert.equal(partial.items.filter(i=>i.phase==='installed').length,4);
    assert.match(partial.errors.join(' '),/fifth-item/);
    assert.equal((await changeDeploy(config,'restore',{deploymentId:preview.deploymentId})).state,'restored');
  } finally { failure.mock.restore(); }
  assert.equal(await fs.readFile(path.join(game,map),'utf8'),'old map');
  assert.equal(await fs.readFile(path.join(game,event),'utf8'),'old events');
  await assert.rejects(fs.stat(path.join(game,script)),{code:'ENOENT'});
  const next=await call('deploy_preview',input);
  const installed=await call('deploy_apply',{deploymentId:next.deploymentId});
  assert.equal(installed.readyToLoad,true);assert.equal(installed.runtime.status,'not_verified');
  assert.deepEqual(installed.runtime.soundEventBanks,preview.runtime.soundEventBanks);
  assert.equal((await call('deploy_apply',{deploymentId:next.deploymentId})).readyToLoad,true);
  await fs.writeFile(path.join(game,event),'user edit');
  const conflict=await call('deploy_restore',{deploymentId:next.deploymentId});
  assert.equal(conflict.state,'restoring');assert.ok(conflict.errors.length);
  assert.equal(await fs.readFile(path.join(game,event),'utf8'),'user edit');
  assert.equal(await fs.readFile(path.join(game,map),'utf8'),'old map');
  await assert.rejects(fs.stat(path.join(game,sound)),{code:'ENOENT'});
  await fs.writeFile(path.join(game,event),'new events');
  assert.equal((await call('deploy_restore',{deploymentId:next.deploymentId})).state,'restored');
  assert.equal((await call('deploy_restore',{deploymentId:next.deploymentId})).state,'restored');
  await assert.rejects(previewDeploy(config,input),{code:'PLAYTEST_BUILD_RETIRED'});
  input.mapBuildId=await build('map');
  const changed=await previewDeploy(config,input),assetRecord=await loadBuild(assetBuildId);
  const builtSound=path.join(assetRecord.directory,'work',assetRecord.record.task.outputDirectory,sound);
  const original=await fs.readFile(builtSound);await fs.appendFile(builtSound,'tampered');
  assert.equal((await changeDeploy(config,'apply',{deploymentId:changed.deploymentId})).readyToLoad,false);
  assert.equal(await fs.readFile(path.join(game,map),'utf8'),'old map');await fs.writeFile(builtSound,original);
  await changeDeploy(config,'restore',{deploymentId:changed.deploymentId});
  const noScript=structuredClone(config),noScriptTarget=noScript.projects[0].deploymentTargets![0];
  delete noScriptTarget.scriptTaskId;delete noScriptTarget.scriptArtifact;
  const four=await previewDeploy(noScript,{...input,scriptBuildId:undefined});assert.equal(four.items.length,4);
  assert.equal((await changeDeploy(noScript,'apply',{deploymentId:four.deploymentId})).readyToLoad,true);
  assert.equal((await changeDeploy(noScript,'restore',{deploymentId:four.deploymentId})).state,'restored');
  input.mapBuildId=await build('map');
  // Exercise the supported upper boundary, with many files sharing one build.
  const many=structuredClone(config);
  const extra=Array.from({length:27},(_,n)=>'textures/deploy_'+n+'.vtex_c');
  const manyOutputs={...output.assets,...Object.fromEntries(extra.map(file=>[file,'new texture']))};
  await fs.writeFile(path.join(content,'writer.mjs'),`import fs from 'node:fs';import path from 'node:path';
    for(const [file,text] of Object.entries(${JSON.stringify(manyOutputs)})){const target=path.join(process.argv[3],file);fs.mkdirSync(path.dirname(target),{recursive:true});fs.writeFileSync(target,text);}`);
  const manyTask=many.projects[0].buildTasks.find(t=>t.taskId==='assets')!;manyTask.artifacts.push(...extra);
  many.projects[0].deploymentTargets![0].extraArtifacts!.push(...extra.map(artifact=>({taskId:'assets',artifact})));
  const started=await startBuild(many,{projectId,taskId:'assets'});
  let finished=false;
  for(let n=0;n<200;n++){const result=await statusBuild(many,{projectId,buildId:started.buildId});
    if(result.state==='succeeded'){finished=true;break;}assert.ok(['queued','running'].includes(result.state));await new Promise(r=>setTimeout(r,50));}
  assert.ok(finished);
  const upper=await previewDeploy(many,{...input,extraBuilds:[{taskId:'assets',buildId:started.buildId}]});
  assert.equal(upper.items.length,32);
  assert.equal((await changeDeploy(many,'apply',{deploymentId:upper.deploymentId})).readyToLoad,true);
  assert.equal((await changeDeploy(many,'restore',{deploymentId:upper.deploymentId})).state,'restored');
  for(const file of extra)await assert.rejects(fs.stat(path.join(game,file)),{code:'ENOENT'});
  const createdPlan=await call('map_plan_create',{projectId,presetId:'shared_assets',mapId:'new_shared'});
  await call('map_create_from_template',{projectId,mapId:'new_shared',planId:createdPlan.planId});
  await connect();
  const reloaded=await call('project_inspect',{projectId});
  assert.deepEqual(reloaded.deploymentTargets.find((t:any)=>t.mapId==='new_shared').extraArtifacts,target.extraArtifacts.slice(1));
  assert.equal(reloaded.registrationIssues.length,0);
  assert.deepEqual(await fs.readFile(path.join(content,'maps/hall.vmap')),bytes);
  const report={status:'passed',testKind:'synthetic_build_artifacts_no_valve_sound_compilation',calls,root,items:5,maxItems:32,
    partialRecovery:true,presetRestart:true,sourceUnchanged:true};
  await fs.writeFile(path.join(root,'report.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report));
} finally {await client?.close();}
