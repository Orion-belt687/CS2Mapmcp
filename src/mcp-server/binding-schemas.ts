import path from 'node:path';
import { z } from 'zod';
import { id, guid, mapQueryInput, snapshot } from './schemas.js';
const relative = z.string().min(1).max(1024).refine(s => !/^(?:[\\/]|[A-Za-z]:)/.test(s) && !s.includes(':'));
export const analysisProfile = z.object({ profileId: id, mapId: id, scriptProjectId: id,
  scriptEntityName: z.string().min(1), scriptAsset: relative,
  scriptArtifactRoot: z.string().refine(path.isAbsolute, '编译产物根须为绝对路径').optional(),
  resourceRoot: relative.default('.'), resources: z.array(z.object({ resourceId: id, path: relative }).strict()).max(128).default([]) }).strict();
export const connectionInput = mapQueryInput.extend({ snapshotId: snapshot,
  entityId: guid.optional(), direction: z.enum(['outgoing', 'incoming', 'both']).default('outgoing'),
  limit: z.number().int().min(1).max(100).default(50), cursor: z.string().max(8192).optional() }).strict();
export const bindingsInput = z.object({ projectId: id, profileId: id, entityId: guid.optional(),
  limit: z.number().int().min(1).max(100).default(50), cursor: z.string().max(8192).optional() }).strict();
export const assetInput = z.object({ projectId: id, profileId: id, resourceId: id,
  kind: z.enum(['pulse_entry', 'material_group', 'animation_parameter']).optional(), name: z.string().max(256).optional() }).strict();
export const graphOutput = z.object({ schemaVersion: z.literal(1), snapshotId: snapshot,
  entities: z.array(z.object({ entityId: guid, className: z.string().nullable(), targetName: z.string().nullable(), resources: z.record(z.string(), z.string().nullable()) })),
  connections: z.array(z.object({ connectionId: guid, sourceEntityId: guid, output: z.string().nullable(), target: z.string().nullable(), targetType: z.number().nullable(),
    input: z.string().nullable(), parameter: z.string().nullable(), targetEntityIds: z.array(guid), resolution: z.string(), evidence: z.unknown(), attributes: z.record(z.string(), z.unknown()) })), limitations: z.array(z.string()) });
