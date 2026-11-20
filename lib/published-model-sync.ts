import { bindingSchema, resolveScene, versionSchema, type SceneDefinition, type SceneVersion } from './scene-schema.ts';

export function defaultDesktopModel(version: SceneVersion) {
  const variant = version.variants?.find(item => item.id === version.defaultVariant);
  return { url: variant?.url ?? version.desktopUrl, format: variant?.format ?? version.format };
}

function sameModel(draft: SceneDefinition, id: string, published: ReturnType<typeof resolveScene>): boolean {
  const version = versionSchema.safeParse(draft.versions[id]);
  const binding = bindingSchema.safeParse(draft.bindings[id]);
  return version.success && binding.success
    && JSON.stringify(version.data) === JSON.stringify(published.version)
    && JSON.stringify({ ...binding.data, sceneVersion: published.bindings?.sceneVersion }) === JSON.stringify(published.bindings);
}

export function matchesPublishedModel(draft: SceneDefinition, published: ReturnType<typeof resolveScene>): boolean {
  return draft.availability === 'ready' && draft.mode === published.definition.mode
    && !!draft.activeVersion && !!published.version && sameModel(draft, draft.activeVersion, published);
}

export function mergePublishedModel(draft: SceneDefinition, published: ReturnType<typeof resolveScene>): SceneDefinition {
  const { version, bindings } = published;
  const sourceId = published.definition.activeVersion;
  if (!sourceId || !version || !bindings) throw Error(published.issue ?? '前台尚无可同步的模型');
  if (draft.mode !== published.definition.mode || draft.kind !== published.definition.kind) {
    throw Error('草稿与前台的场景类型或漫游模式不同，请先调整草稿');
  }

  const contentIds = new Set(draft.content.map(item => item.id));
  const missing = [...new Set([...bindings.markers, ...bindings.locations]
    .map(item => item.placeId).filter(id => !contentIds.has(id)))];
  if (missing.length) throw Error(`草稿缺少已发布热点所需的图文：${missing.join('、')}`);
  if (matchesPublishedModel(draft, published)) return draft;

  const occupied = (id: string) => Object.hasOwn(draft.versions, id) || Object.hasOwn(draft.bindings, id);
  let id = sourceId;
  for (let copy = 1; occupied(id) && !sameModel(draft, id, published); copy++) {
    id = `${sourceId}-published${copy === 1 ? '' : `-${copy}`}`;
  }

  return {
    ...draft,
    availability: 'ready',
    activeVersion: id,
    versions: { ...draft.versions, [id]: version },
    bindings: { ...draft.bindings, [id]: { ...bindings, sceneVersion: id } },
  };
}
