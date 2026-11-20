import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import {defaultDesktopModel, matchesPublishedModel, mergePublishedModel} from '../lib/published-model-sync.ts';
import {resolveScene, sceneSchema} from '../lib/scene-schema.ts';

const catalog = JSON.parse(readFileSync(new URL('../config/scenes.json', import.meta.url), 'utf8'));
const museum = sceneSchema.parse(catalog.scenes.find((scene: {id:string}) => scene.id === 'navigation-museum'));
const published = resolveScene(museum);
const id = museum.activeVersion!;

test('sync copies the published model with its indoor calibration and preserves draft content', () => {
  const draft = {...museum, title:'草稿标题', summary:'未发布修改', availability:'pending' as const, activeVersion:null, versions:{}, bindings:{}};
  const saved = mergePublishedModel(draft, published);
  assert.notEqual(saved, draft);
  assert.equal(saved.title, draft.title);
  assert.equal(saved.summary, draft.summary);
  assert.deepEqual(saved.content, draft.content);
  assert.equal(saved.activeVersion, id);
  assert.deepEqual(resolveScene(saved).bindings?.navigation, published.bindings?.navigation);
  assert.deepEqual(defaultDesktopModel(resolveScene(saved).version!), {url:published.version?.variants[0].url,format:'sog'});
  assert.ok(matchesPublishedModel(saved, published));
  assert.equal(mergePublishedModel(saved, published), saved);
});

test('sync preserves a conflicting version and reuses the imported copy on later syncs', () => {
  const original = {...published.version!, desktopUrl:'/old.sog'};
  const draft = {...museum, versions:{[id]:original}};
  const saved = mergePublishedModel(draft, published);
  assert.notEqual(saved.activeVersion, id);
  assert.equal(saved.versions[id], original);
  assert.equal(resolveScene(saved).bindings?.sceneVersion, saved.activeVersion);
  const reselected = mergePublishedModel({...saved, activeVersion:id}, published);
  assert.equal(reselected.activeVersion, saved.activeVersion);
  assert.equal(Object.keys(reselected.versions).length, 2);
});

test('sync rejects an incompatible mode or a missing hotspot story', () => {
  assert.throws(() => mergePublishedModel({...museum, mode:'orbit'}, published), /漫游模式不同/);
  const source = resolveScene({...museum, bindings:{[id]:{...published.bindings,
    locations:[{placeId:museum.content[0].id,viewId:published.bindings!.camera.initialViewId}],
    markers:[{placeId:museum.content[0].id,position:[0,0,0]}],
  }}});
  assert.throws(() => mergePublishedModel({...museum, content:[]}, source), /草稿缺少已发布热点/);
});
