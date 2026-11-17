import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readFile, unlink, access } from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { createBatch, writeBatch } from '../.local/dist/src/mcp-server/candidate-workflows.js';
import { createTextCandidate, writeTextSource } from '../.local/dist/src/mcp-server/text-candidates.js';

const root = await mkdtemp(path.resolve('.local/p7c-text-'));
const projectId = 'test', oldFile = path.join(root,'existing.cfg'), newFile = path.join(root,'new.js');
const config = { projects:[{ projectId, rootPath:root, textWritesEnabled:true, textFiles:[
  {fileId:'existing',path:'existing.cfg'}, {fileId:'new',path:'new.js'}
]}] };
const original = 'enabled=0\r\n';
const content = 'export {};\n';
await writeFile(oldFile, original);
const files = [{fileId:'existing',snapshotId:createHash('sha256').update(original).digest('hex').toUpperCase(),
  edits:[{oldText:'enabled=0',newText:'enabled=1'}]}, {fileId:'new',snapshotId:'absent',content}];
const batch = await createBatch(config,{projectId,files});
const request = {projectId,batchId:batch.batchId,batchSnapshotId:batch.batchSnapshotId,editorClosed:true};
await writeFile(newFile, 'user file');
await assert.rejects(writeBatch(config,'commit',request), /后续修改/);
assert.equal(await readFile(oldFile,'utf8'),original);
assert.equal(await readFile(newFile,'utf8'),'user file');
await unlink(newFile);
await writeBatch(config,'commit',request);
assert.equal(await readFile(newFile,'utf8'),content);
assert.equal(await readFile(oldFile,'utf8'),'enabled=1\r\n');
await writeFile(newFile, 'edited');
await assert.rejects(writeBatch(config,'restore',request), /后续修改/);
assert.equal(await readFile(newFile,'utf8'),'edited');
await writeFile(newFile,content);
await writeBatch(config,'restore',request);
assert.equal(await readFile(oldFile,'utf8'),original);
await assert.rejects(access(newFile),{code:'ENOENT'});
const single = await createTextCandidate(config,{projectId,...files[1]});
const write = {projectId,fileId:'new',planId:single.planId,editorClosed:true};
await writeTextSource(config,'commit',{...write,expectedSourceSnapshotId:'absent',candidateSnapshotId:single.candidateSnapshotId});
await writeTextSource(config,'restore',{...write,expectedSourceSnapshotId:single.candidateSnapshotId});
await assert.rejects(access(newFile),{code:'ENOENT'});
console.log('P7-C single and mixed batch creation, conflict and restore passed.');
