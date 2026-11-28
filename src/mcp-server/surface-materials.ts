import profiles from '../MapAdapter/SurfaceMaterialProfiles.json' with { type: 'json' };

export const developmentMaterials = Object.keys(profiles.development);
const developmentList = developmentMaterials.join('、');
const verifiedMaterials = Object.keys(profiles.verified);
const blendMaterials = Object.entries(profiles.verified)
  .filter(([, profile]) => 'blend' in profile && profile.blend).map(([name]) => name);

export const catalogMaterialHint = '从 map_geometry_catalog 的 materials 选材。若从 asset_search 选择已登记来源中的其他材质，将其完整逻辑名加入计划顶层 selectedMaterials。';
export const developmentMaterialHint = '限已知纹理尺寸的开发材质，包括 ' + developmentList + '。';
export const texturedMaterialHint = '可用开发材质 ' + developmentList + '，以及已验证的实景材质 ' +
  verifiedMaterials.join('、') + '。实景材质须加入计划顶层 selectedMaterials，编译资源须匹配登记哈希。';
export const blendMaterialHint = '支持的混合材质为 ' + blendMaterials.join('、') +
  '。将选用的材质加入计划顶层 selectedMaterials，编译资源须匹配登记哈希。';
