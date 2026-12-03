import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {sceneSchema,resolveScene,walkPreviewIssue} from '../lib/scene-schema.ts';
import {edgeDistance,isWalkable,moveWithinBounds,type Point2} from '../lib/walk-geometry.ts';
const data=JSON.parse(fs.readFileSync(new URL('../config/scenes.json',import.meta.url),'utf8'));
const main=()=>structuredClone(data.scenes[0]);
test('main campus and museum resolve while navigation building is pending',()=>{
 const scenes=data.scenes.map((s:unknown)=>resolveScene(sceneSchema.parse(s)));
 assert.ok(scenes[0].version);assert.equal(scenes[1].version,null);
 const museum=scenes[2];
 assert.ok(museum.version);
 assert.equal(museum.definition.mode,'walk');
 assert.equal(museum.version.format,'sog');
 assert.equal(museum.version.mobileFormat,'sog');
 assert.ok(museum.version.mobileUrl?.endsWith('-mobile.sog'));
});
test('museum navigation leaves a loop around the central exhibit and blocks both displays and the wall',()=>{
 const museum=resolveScene(sceneSchema.parse(data.scenes[2]));
 const nav=museum.bindings?.navigation;
 assert.ok(nav);
 const loop:Point2[]=[[-2.7,1.8],[-2.35,-1.9],[2.7,-2],[2.55,1.6],[1.7,2.7],[-2.7,1.8]];
 for(let i=1;i<loop.length;i++){
  const start=loop[i-1],end=loop[i];
  const reached=moveWithinBounds(start,[end[0]-start[0],end[1]-start[1]],nav);
  assert.ok(Math.hypot(reached[0]-end[0],reached[1]-end[1])<0.001);
 }
 for(const p of [[0,0],[-2.4,-3],[-4,4]] satisfies Point2[])assert.equal(isWalkable(p,nav),false);
});
test('museum side display preserves the slide up to a second contact with the exterior wall',()=>{
 const museum=resolveScene(sceneSchema.parse(data.scenes[2]));
 const nav=museum.bindings?.navigation;
 assert.ok(nav);
 const start:Point2=[-2.610381944124639,-3.7833427049217523];
 const input:Point2=[-0.016455436905136574,0.0073633277980183105];
 const contact=moveWithinBounds(start,input,nav);

 assert.ok(contact[0]<start[0]-.004);
 assert.ok(isWalkable(contact,nav));
 for(const poly of [nav.walkable[0],nav.obstacles[1]]){
  const distance=Math.min(...poly.map((a,i)=>edgeDistance(contact,a,poly[(i+1)%poly.length])));
  assert.ok(Math.abs(distance-nav.radius)<1e-7);
 }
 assert.deepEqual(moveWithinBounds(contact,input,nav),contact);
 const retreat=moveWithinBounds(contact,[.02,.01],nav);
 assert.ok(retreat[0]>contact[0]+.01);
 assert.ok(isWalkable(retreat,nav));
});
test('bad active version and binding mismatch fail closed without losing content',()=>{
 const s=main();s.bindings[s.activeVersion].sceneVersion='wrong';const result=resolveScene(sceneSchema.parse(s));
 assert.equal(result.version,null);assert.ok(result.definition.content.length);assert.match(result.issue!,/版本/);
 s.activeVersion='missing';assert.equal(resolveScene(sceneSchema.parse(s)).version,null);
});
test('invalid view links and duplicate variants disable only this scene',()=>{
 const s=main();s.bindings[s.activeVersion].locations=[{placeId:s.content[0].id,viewId:'missing'}];assert.equal(resolveScene(sceneSchema.parse(s)).version,null);
 const d=main();d.versions[d.activeVersion].variants.push(d.versions[d.activeVersion].variants[0]);assert.equal(resolveScene(sceneSchema.parse(d)).version,null);
});
test('museum requires calibration and every view inside boundaries',()=>{
 const s=main();s.kind='indoor';s.mode='walk';const b=s.bindings[s.activeVersion];b.navigation={calibrated:false,floorY:0,eyeHeight:1.6,radius:.25,speed:1.2,walkable:[[[0,0],[10,0],[10,10],[0,10]]],obstacles:[]};
 b.views=[{id:'entry',name:'入口',camera:[2,1.6,2],target:[2,1.6,1]}];b.camera.initialViewId='entry';
 assert.equal(resolveScene(sceneSchema.parse(s)).version,null);
 b.navigation.calibrated=true;assert.ok(resolveScene(sceneSchema.parse(s)).version);
 b.views[0].camera=[.1,1.6,2];assert.equal(resolveScene(sceneSchema.parse(s)).version,null);
});
test('rolling back selects matching old resource and bindings',()=>{
 const s=main();s.activeVersion='yujiatou-test-v1';const r=resolveScene(sceneSchema.parse(s));assert.ok(r.version);assert.match(r.version!.desktopUrl,/test-v1/);assert.equal(r.bindings!.sceneVersion,s.activeVersion);
});

test('editor defaults to walking for a calibrated indoor entry and only offers calibration when necessary',()=>{
 const museum=resolveScene(sceneSchema.parse(data.scenes[2]));
 assert.ok(museum.bindings?.navigation);
 const binding=museum.bindings;
 assert.equal(walkPreviewIssue('walk',binding),null);
 assert.equal(walkPreviewIssue('orbit',null),null);
 assert.match(walkPreviewIssue('walk',null)!,/绘制并确认/);
 assert.match(walkPreviewIssue('walk',{...binding,navigation:{...museum.bindings.navigation,calibrated:false}})!,/绘制并确认/);
 assert.match(walkPreviewIssue('walk',{...binding,camera:{...binding.camera,initialViewId:'missing'}})!,/入口视角/);
 const invalidEntry=structuredClone(binding);
 const entry=invalidEntry.views.find(view=>view.id===invalidEntry.camera.initialViewId)!;
 entry.camera[1]+=1;
 assert.match(walkPreviewIssue('walk',invalidEntry)!,/视点高度/);
});
