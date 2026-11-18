import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtemp,readFile,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
const root=path.resolve('.');
const dir=await mkdtemp(path.join(root,'.local/p9-test-'));
const text=await readFile('src/MapAdapter/BoxMesh.kv2','utf8');
const meshId='00000000-0000-4000-a000-000000000001';
const hash=s=>createHash('sha256').update(s).digest('hex').toUpperCase();
const map=path.join(dir,'box.vmap');
await writeFile(map,text);
await writeFile(path.join(dir,'config.json'),JSON.stringify({configVersion:1,projects:[{projectId:'test',rootPath:dir,maps:[{mapId:'box',path:'box.vmap'}]}]}));
const client=new Client({name:'p9-mesh-test',version:'1'});
await client.connect(new StdioClientTransport({command:process.execPath,args:[path.join(root,'.local/dist/src/mcp-server/server.js')],
  env:{...process.env,CS2_MCP_CONFIG:path.join(dir,'config.json')},stderr:'pipe'}));
async function inspect(snapshotId=hash(text),id=meshId){return client.callTool({name:'map_inspect_mesh',arguments:{projectId:'test',mapId:'box',snapshotId,meshId:id}});}
try{
  const before=(await inspect()).structuredContent;
  assert.equal(before.faces.length,6); assert.equal(before.vertices.length,8);
  assert.equal(before.topology.edgeNextIndices.length,24);
  assert.deepEqual(before.faces.map(f=>f.edges.length),[4,4,4,4,4,4]);
  for(const face of before.faces){
    assert.equal(face.uv.length,4);
    // A cube centered at zero has outward winding iff each face normal points toward its center.
    const center=face.vertices.reduce((a,p)=>a.map((n,i)=>n+p[i]/4),[0,0,0]);
    assert.ok(center.reduce((s,n,i)=>s+n*face.normal[i],0)>0);
  }
  assert.equal((await inspect('0'.repeat(64))).structuredContent.code,'MAP_CHANGED');
  assert.equal((await inspect(hash(text),'00000000-0000-4000-a000-000000000099')).structuredContent.code,'MESH_NOT_FOUND');
  // A single authored UV corner differs; every face mapping and other corner must survive reading.
  const changed=text.replace(/("name" "string" "texcoord:0"[\s\S]*?"data" "vector2_array"\s*\[\s*)"[^"]+"/, '$1"13 17"');
  assert.notEqual(changed,text); await writeFile(map,changed);
  const after=(await inspect(hash(changed))).structuredContent;
  assert.equal(after.topologyHash,before.topologyHash);
  assert.deepEqual(after.vertices,before.vertices);
  const a=before.faces.flatMap(f=>f.uv),b=after.faces.flatMap(f=>f.uv);
  assert.equal(a.filter((v,i)=>JSON.stringify(v)!==JSON.stringify(b[i])).length,1);
  const painted=text.replace(/("materials" "string_array"\s*\[\s*)/, '$1"materials/dev/reflectivity_30.vmat",\n')
    .replace(/("name" "string" "materialindex:0"[\s\S]*?"data" "int_array"\s*\[\s*)"0"/, '$1"1"');
  await writeFile(map,painted);
  const facePaint=(await inspect(hash(painted))).structuredContent;
  assert.equal(facePaint.topologyHash,before.topologyHash);
  assert.deepEqual(facePaint.faces.map(f=>f.uv),before.faces.map(f=>f.uv));
  // Index 1 now selects the original material; the five remaining faces select the inserted one.
  assert.equal(facePaint.faces.filter(f=>f.material===before.faces[0].material).length,1);
  const bad=text.replace(/("edgeNextIndices" "int_array"\s*\[\s*)"\d+"/,'$1"9999"');
  await writeFile(map,bad);
  const rejected=await inspect(hash(bad)); assert.equal(rejected.isError,true); assert.equal(rejected.structuredContent.code,'MESH_NOT_SUPPORTED');
  assert.equal(hash(await readFile(map)),hash(bad));
  console.log(JSON.stringify({status:'passed',faces:6,vertices:8,checks:['winding','streams','single UV corner','material index resolution','stale snapshot','missing mesh','broken topology','read-only'],directory:dir}));
}finally{await client.close();}
