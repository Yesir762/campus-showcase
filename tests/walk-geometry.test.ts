import test from 'node:test';
import assert from 'node:assert/strict';
import {isWalkable,moveWithinBounds,movementDelta} from '../lib/walk-geometry.ts';
import type {Navigation} from '../lib/walk-geometry.ts';
const nav:Navigation={calibrated:true,floorY:0,eyeHeight:1.6,radius:.25,speed:1.2,walkable:[[[0,0],[10,0],[10,10],[0,10]]],obstacles:[[[4,2],[4.05,2],[4.05,8],[4,8]]]};
test('radius keeps camera clear of walls, corners, and displays',()=>{
 assert.equal(isWalkable([.1,.1],nav),false);assert.equal(isWalkable([.25,.25],nav),true);
 assert.equal(isWalkable([3.9,5],nav),false);assert.equal(isWalkable([5,5],nav),true);
 assert.equal(isWalkable([2,2],{...nav,calibrated:false}),false);
});
test('a large displacement cannot cross a thin obstacle or exterior wall',()=>{
 const p=moveWithinBounds([2,5],[6,0],nav);assert.ok(p[0]<=3.75);assert.ok(isWalkable(p,nav));
 const outside=moveWithinBounds([2,1],[-10,0],nav);assert.ok(outside[0]>=.25-1e-7);
});
test('repeated diagonal input slides along an obstacle, and can immediately back away',()=>{
 let p: [number, number]=[3.75,5];
 for(let frame=0;frame<10;frame++){
  p=moveWithinBounds(p,[.08,.08],nav);
  assert.ok(isWalkable(p,nav));
 }
 assert.ok(Math.abs(p[0]-3.75)<1e-8 && Math.abs(p[1]-5.8)<1e-8);
 assert.deepEqual(moveWithinBounds(p,[.08,0],nav),p);
 assert.ok(moveWithinBounds(p,[-.08,0],nav)[0]<p[0]);
});
test('collision preserves movement along a slanted edge',()=>{
 const diagonalWall: Navigation={...nav,obstacles:[[[3,3],[7,7],[6.9,7.1],[2.9,3.1]]]};
 const offset=nav.radius/Math.sqrt(2);
 const start: [number, number]=[5+offset,5-offset];
 const end=moveWithinBounds(start,[0,.1],diagonalWall);
 assert.ok(Math.abs(end[0]-start[0]-.05)<1e-8 && Math.abs(end[1]-start[1]-.05)<1e-8);
 assert.ok(isWalkable(end,diagonalWall));
});
test('sliding follows the rounded clearance around a convex corner',()=>{
 const exhibit: Navigation={...nav,obstacles:[[[4,4],[6,4],[6,6],[4,6]]]};
 let p: [number, number]=[3.75,5.95];
 for(let frame=0;frame<12;frame++){
  p=moveWithinBounds(p,[.08,.08],exhibit);
  assert.ok(isWalkable(p,exhibit));
 }
 assert.ok(p[0]>4.3 && p[1]>6.25);
});
test('slides along the exterior wall and stops when both directions are blocked',()=>{
 const side=moveWithinBounds([.25,1],[-.08,-.08],nav);
 assert.ok(Math.abs(side[0]-.25)<1e-8 && Math.abs(side[1]-.92)<1e-8);
 assert.deepEqual(moveWithinBounds([.25,.25],[-.08,-.08],nav),[.25,.25]);
});
test('diagonal movement is normalized and slow frames are bounded',()=>{
 const direct=movementDelta([1,0],0,1.2,.1),diagonal=movementDelta([1,1],0,1.2,.1);
 assert.ok(Math.abs(Math.hypot(...direct)-Math.hypot(...diagonal))<1e-9);
 assert.ok(Math.hypot(...movementDelta([1,0],0,1.2,2))<=.120001);
});
test('narrow corridor refuses character when clearance is insufficient',()=>{
 assert.equal(isWalkable([.2,2],{...nav,walkable:[[[0,0],[.4,0],[.4,5],[0,5]]],obstacles:[]}),false);
});
