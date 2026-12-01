import type {Point2} from './walk-geometry.ts';

type Point3 = [number,number,number];

export function intersectGround(start:Point3,end:Point3,floorY:number):Point2|null {
  const dy=end[1]-start[1];
  if(Math.abs(dy)<1e-8)return null;
  const t=(floorY-start[1])/dy;
  if(t<0||t>1||!Number.isFinite(t))return null;
  return [start[0]+(end[0]-start[0])*t,start[2]+(end[2]-start[2])*t];
}

// Clip closed ground polygons before perspective division.
export function clipGroundPolygon(points:Point2[],depth:(point:Point2)=>number,near:number):Point2[]{
  const result:Point2[]=[];
  for(let i=0;i<points.length;i++){
    const a=points[(i+points.length-1)%points.length],b=points[i];
    const depthA=depth(a),depthB=depth(b);
    if((depthA>=near)!==(depthB>=near)){
      const ratio=(near-depthA)/(depthB-depthA);
      result.push([a[0]+(b[0]-a[0])*ratio,a[1]+(b[1]-a[1])*ratio]);
    }
    if(depthB>=near)result.push(b);
  }
  return result;
}
