// Generate an A0 inspection map with existing box/group operations. No A1 wedge writer is implied.
import assert from 'node:assert/strict';
import {constants} from 'node:fs';
import {copyFile,mkdir,mkdtemp,readFile,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {z} from 'zod';
import {query,runProcess} from '../../../.local/dist/src/mcp-server/adapter.js';
import {loadConfig} from '../../../.local/dist/src/mcp-server/config.js';
import {planEdit,applyEdit} from '../../../.local/dist/src/mcp-server/connection-edits.js';
import {editInput} from '../../../.local/dist/src/mcp-server/map-edit-records.js';
import {planCreation,createMap} from '../../../.local/dist/src/mcp-server/map-creation.js';
const config=await loadConfig();
const installed=config.projects.find(p=>p.projectId==='mcp_lab');
assert.ok(installed,'mcp_lab project is required');
const gameRoot=path.resolve(installed.rootPath,'../../..');
const native=path.join(gameRoot,'content/csgo/maps/editor/toolscene_default.vmap');
const originalLab=path.join(installed.rootPath,installed.maps.find(m=>m.mapId==='mcp_lab').path);
const original=await query('summary',originalLab,{},z.any());
await mkdir('.local/p9',{recursive:true});
const directory=await mkdtemp(path.resolve('.local/p9/garage-'));
const work=path.join(directory,'work.vmap');
await copyFile(native,path.join(directory,'native-source.vmap'),constants.COPYFILE_EXCL);
const seedExport=await runProcess(['sample-seed','--map',native,'--directory',directory]);
await copyFile(seedExport.path,work,constants.COPYFILE_EXCL);
const nativeSummary=await query('summary',work,{},z.any());
const local=structuredClone(config);
local.projects=[{...installed,rootPath:directory,maps:[{mapId:'garage_work',path:'work.vmap'}],
  mapTemplates:[],buildTasks:[],deploymentTargets:[],analysisProfiles:[],sourceWritesEnabled:true}];
const identity={projectId:'mcp_lab',mapId:'garage_work'};
const operations=[];
async function apply(operation){
  if (['delete_objects','transform_objects'].includes(operation.type)) operation={type:'compose',steps:[{operation}]};
  const {snapshotId}=await query('summary',work,{},z.any());
  const plan=await planEdit(local,editInput.parse({...identity,snapshotId,operation}));
  const candidate=await applyEdit(local,{...identity,planId:plan.planId});
  // Only the private working copy advances. Every candidate and semantic diff stays immutable.
  await copyFile(candidate.candidatePath,work);
  operations.push({operation,planId:plan.planId,candidatePath:candidate.candidatePath,snapshotId:candidate.candidateSnapshotId});
  return {...plan,...candidate};
}
const nativeGeometry=await query('geometry',work,{spatial:{},limit:50},z.any());
assert.equal(nativeGeometry.total,1);
// Preserve the native post-processing volume, including its unknown subdivision binding.
// It is editor infrastructure inside the garage foundation, not generated geometry.
const nativeMeshId=nativeGeometry.objects[0].objectId;
const gray='materials/dev/reflectivity_30.vmat', grid='materials/dev/dev_measuregeneric01.vmat';
const steps=[];
function box(alias,origin,size,material=gray){steps.push({alias,operation:{type:'create_world_box',coordinateSpace:'local',origin,size,material}});}
function entity(alias,className,origin,extra={}){steps.push({alias,operation:{type:'create_entity',coordinateSpace:'local',className,origin,...extra}});}
box('ground',[-128,0,-16],[1792,1280,32],grid);
box('garage_floor',[320,0,64],[640,512,128]);
box('back_wall',[648,0,288],[16,544,320]);
box('south_wall',[320,-264,288],[640,16,320]);
box('north_wall',[320,264,288],[640,16,320]);
box('front_left',[0,-200,288],[16,144,320]);
box('front_right',[0,200,288],[16,144,320]);
box('header',[0,0,384],[16,256,128],grid);
box('roof',[320,0,456],[672,560,16]);
box('button_platform',[392,208,160],[144,96,64],grid);
box('button_marker',[430,242,232],[24,16,32],grid);
const length=Math.hypot(512,128),pitch=-Math.atan2(128,512)*180/Math.PI;
box('ramp',[-256,0,-8],[length,256,16],grid);
for(const x of [-512,0])for(const y of [-152,152])box(`marker_${x===0?'top':'foot'}_${y>0?'n':'s'}`,[x,y,(x===0?128:0)+24],[16,16,48],grid);
entity('ct','info_player_counterterrorist',[-768,-80,8],{targetName:'garage_ct',angles:[0,0,0]});
entity('t','info_player_terrorist',[-768,80,8],{targetName:'garage_t',angles:[0,0,0]});
entity('start','info_player_start',[-800,0,8]);
entity('light','light_omni2',[320,0,384],{lumens:4000,range:768,color:[255,240,216]});
entity('title','point_worldtext',[-768,0,2],{message:'P9-A0 / MCP GARAGE\nRAMP -> GARAGE -> SIDE STAIRS -> PLATFORM',fontSize:24});
entity('platform_label','point_worldtext',[392,208,194],{message:'BUTTON PLATFORM\nGEOMETRY ONLY',fontSize:14});
const built=await apply({type:'compose',steps});
await copyFile(work,path.join(directory,'flat-baseline.vmap'),constants.COPYFILE_EXCL);
const flatSummary=await query('summary',work,{},z.any());
const before=await query('mesh',work,{snapshotId:flatSummary.snapshotId,meshId:built.aliases.ramp},z.any());
await apply({type:'transform_objects',coordinateSpace:'world',objectIds:[built.aliases.ramp],pivot:[-256,0,0],angles:[pitch,0,0],translation:[0,0,64]});
await copyFile(work,path.join(directory,'slope-result.vmap'),constants.COPYFILE_EXCL);
const slopeSummary=await query('summary',work,{},z.any());
const after=await query('mesh',work,{snapshotId:slopeSummary.snapshotId,meshId:built.aliases.ramp},z.any());
assert.equal(before.topologyHash,after.topologyHash);
assert.deepEqual(before.vertices,after.vertices);
assert.deepEqual(before.streams,after.streams);
const stairs=await apply({type:'create_mesh_group',coordinateSpace:'local',origin:[128,208,128],parts:Array.from({length:8},(_,i)=>({origin:[24*(i+0.5),0,4*(i+1)],size:[24,96,8*(i+1)],material:grid}))});
await apply({type:'create_mesh_group',coordinateSpace:'local',origin:[-736,-384,0],angles:[0,30,0],parts:[
  {origin:[0,0,16],size:[96,32,32],material:grid},{origin:[32,0,48],size:[32,32,32],material:gray}]});
const final=await query('summary',work,{},z.any());
const spatial=await query('geometry',work,{spatial:{kind:'mesh'},limit:50},z.any());
assert.equal(spatial.nextCursor,null);
const ramp=spatial.objects.find(o=>o.objectId===built.aliases.ramp);
// Evaluate all four top corners independently against the intended plane z=(x+512)/4.
const top=after.faces.find(f=>f.normal[2]>0.99);
const matrix=ramp.world.matrix;
const corners=top.vertices.map(([x,y,z])=>[0,1,2].map(i=>x*matrix[i]+y*matrix[i+4]+z*matrix[i+8]+matrix[i+12]));
for(const [x,,z] of corners)assert.ok(Math.abs(z-(x+512)/4)<0.001);
assert.ok(Math.abs(Math.min(...corners.map(p=>p[0]))+512)<0.001);
assert.ok(Math.abs(Math.max(...corners.map(p=>p[2]))-128)<0.001);
const inspections={};
for(const object of spatial.objects.filter(o=>o.objectId!==nativeMeshId))inspections[object.objectId]=await query('mesh',work,{snapshotId:final.snapshotId,meshId:object.objectId},z.any());
const treads=spatial.objects.filter(o=>o.parentId===stairs.rootId).sort((a,b)=>a.bounds.min[0]-b.bounds.min[0]);
assert.equal(treads.length,8);
for(const [i,tread] of treads.entries()){
  assert.deepEqual(tread.bounds.min,[128+i*24,160,128]);
  assert.deepEqual(tread.bounds.max,[152+i*24,256,136+i*8]);
}
local.projects[0].mapTemplates=[{templateId:'p9_a0_garage',mapId:'garage_work',snapshotId:final.snapshotId,description:'A0 garage: tilted solid slab, 8-step group, raised floor and door clearance; Hammer pending'}];
const creation=await planCreation(local,{projectId:'mcp_lab',mapId:'mcp_garage',templateId:'p9_a0_garage'});
const published=await createMap(local,{projectId:'mcp_lab',mapId:'mcp_garage',planId:creation.planId});
assert.equal((await query('summary',originalLab,{},z.any())).snapshotId,original.snapshotId);
const manifest={status:'generated_for_hammer',directory,seedExport,nativeTemplate:{path:native,snapshotId:seedExport.sourceSnapshotId,seedSnapshotId:nativeSummary.snapshotId,preservedMeshId:nativeMeshId},
  originalLab:{path:originalLab,snapshotId:original.snapshotId,unchanged:true},map:published.sourcePath,snapshotId:final.snapshotId,
  aliases:built.aliases,stairsGroup:stairs.rootId,operations,ramp:{kind:'rotated_solid_box_not_wedge',pitch,length,topCorners:corners,bounds:ramp.bounds},
  expected:{rampFoot:[-512,0,0],rampTop:[0,0,128],stairs:{startX:128,endX:320,width:96,steps:8,rise:8,depth:24,startZ:128,endZ:192},door:{width:256,bottomZ:128,topZ:320},roofBottomZ:448},
  verification:{structure:'passed',flatSlopePair:'transform_only; mesh topology, vertices and streams equal',hammer:'not_run',compile:'not_run',gameplay:'not_run',wedge:'pending_Hammer_sample',faceMaterialUV:'pending_Hammer_pair'}};
await writeFile(path.join(directory,'manifest.json'),JSON.stringify(manifest,null,2));
await writeFile(path.join(directory,'mesh-inspections.json'),JSON.stringify(inspections,null,2));
await writeFile(path.join(directory,'ramp-comparison.json'),JSON.stringify({before,after},null,2));
await writeFile('.local/p9/garage-latest.json',JSON.stringify(manifest,null,2));
console.log(JSON.stringify({map:published.sourcePath,snapshotId:final.snapshotId,directory,meshes:spatial.objects.length,verification:manifest.verification}));
