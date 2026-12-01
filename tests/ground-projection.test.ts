import assert from 'node:assert/strict';
import {test} from 'node:test';
import {intersectGround,clipGroundPolygon} from '../lib/ground-projection.ts';

test('vertical and oblique camera rays recover the same ground coordinates',()=>{
  assert.deepEqual(intersectGround([2,20,-3],[2,-20,-3],1),[2,-3]);
  assert.deepEqual(intersectGround([0,3,-1],[4,-1,-5],1),[2,-3]);
  assert.deepEqual(intersectGround([0,3,-1],[4,-1,-5],0),[3,-4]);
});
test('a ray parallel to, facing away from, or ending before the floor does not pick a point',()=>{
  assert.equal(intersectGround([0,2,0],[0,2,3],0),null);
  assert.equal(intersectGround([0,2,0],[0,3,3],0),null);
  assert.equal(intersectGround([0,2,0],[0,1,3],0),null);
});
test('partly obscured perspective polygons retain the portions in front of the near plane',()=>{
  assert.deepEqual(clipGroundPolygon([[-2,-1],[2,-1],[2,1],[-2,1]],([x])=>x,0),[[0,-1],[2,-1],[2,1],[0,1]]);
  assert.deepEqual(clipGroundPolygon([[-2,-1],[-1,-1],[-1,1]],([x])=>x,0),[]);
});
