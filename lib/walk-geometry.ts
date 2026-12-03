export type Point2 = [number, number];
export type Navigation = {
  calibrated: boolean; floorY: number; eyeHeight: number; radius: number; speed: number;
  walkable: Point2[][]; obstacles: Point2[][];
};
export function insidePolygon(p: Point2, polygon: Point2[]): boolean {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const a = polygon[i], b = polygon[j];
    if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < (b[0] - a[0]) * (p[1] - a[1]) / (b[1] - a[1]) + a[0]) inside = !inside;
  }
  return inside;
}
function closestPointOnEdge(p: Point2, a: Point2, b: Point2): Point2 {
  const dx = b[0] - a[0], dz = b[1] - a[1];
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / (dx * dx + dz * dz || 1)));
  return [a[0] + t * dx, a[1] + t * dz];
}
export function edgeDistance(p: Point2, a: Point2, b: Point2): number {
  const closest = closestPointOnEdge(p, a, b);
  return Math.hypot(p[0] - closest[0], p[1] - closest[1]);
}
function distanceToBoundary(p: Point2, polygon: Point2[]): number {
  return Math.min(...polygon.map((a, i) => edgeDistance(p, a, polygon[(i + 1) % polygon.length])));
}
function hasWalkableClearance(p: Point2, polygon: Point2[], clearance: number): boolean {
  return insidePolygon(p, polygon) && distanceToBoundary(p, polygon) >= clearance;
}
function blocksMovement(p: Point2, polygon: Point2[], clearance: number): boolean {
  return insidePolygon(p, polygon) || distanceToBoundary(p, polygon) < clearance;
}
function hasClearance(p: Point2, nav: Navigation, clearance: number): boolean {
  return nav.walkable.some(poly => hasWalkableClearance(p, poly, clearance))
    && !nav.obstacles.some(poly => blocksMovement(p, poly, clearance));
}

function clearanceTolerance(radius: number): number {
  return Math.min(1e-7, radius * 1e-6);
}

export function isWalkable(p: Point2, nav: Navigation): boolean {
  return nav.calibrated && hasClearance(p, nav, nav.radius - clearanceTolerance(nav.radius));
}

const dot = (a: Point2, b: Point2) => a[0] * b[0] + a[1] * b[1];
const along = (p: Point2, direction: Point2, distance: number): Point2 =>
  [p[0] + direction[0] * distance, p[1] + direction[1] * distance];

type SweepContact = { distance: number; normal: Point2 | null };

function sweepCircle(position: Point2, direction: Point2, length: number, nav: Navigation, radius: number, epsilon: number): SweepContact | null {
  // Walkability can change only at the sides or rounded ends of a radius-wide edge.
  const crossings = [0, length];
  const addCrossing = (distance: number) => {
    if (distance > 0 && distance < length) crossings.push(distance);
  };
  for (const polygon of [...nav.walkable, ...nav.obstacles]) {
    for (let i = 0; i < polygon.length; i++) {
      const a = polygon[i], b = polygon[(i + 1) % polygon.length];
      const fromVertex: Point2 = [position[0] - a[0], position[1] - a[1]];
      const across = fromVertex[0] * direction[1] - fromVertex[1] * direction[0];
      if (Math.abs(across) < radius) {
        const center = -dot(fromVertex, direction);
        const halfChord = Math.sqrt((radius - across) * (radius + across));
        addCrossing(center - halfChord);
        addCrossing(center + halfChord);
      }

      const edgeLength = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (edgeLength === 0) continue;
      const tangent: Point2 = [(b[0] - a[0]) / edgeLength, (b[1] - a[1]) / edgeLength];
      const normal: Point2 = [-tangent[1], tangent[0]];
      const normalSpeed = dot(direction, normal);
      if (normalSpeed === 0) continue;
      for (const offset of [-radius, radius]) {
        const distance = (offset - dot(fromVertex, normal)) / normalSpeed;
        const edgePosition = dot(fromVertex, tangent) + distance * dot(direction, tangent);
        if (edgePosition >= 0 && edgePosition <= edgeLength) addCrossing(distance);
      }
    }
  }
  crossings.sort((a, b) => a - b);

  // Resolve intervals against the full region so overlapping walkable polygons can be crossed.
  let previous = position;
  for (let i = 1; i < crossings.length; i++) {
    const distance = crossings[i - 1];
    if (crossings[i] - distance <= epsilon) continue;
    const probe = along(position, direction, (distance + crossings[i]) / 2);
    if (hasClearance(probe, nav, radius - epsilon)) {
      previous = probe;
      continue;
    }

    const contact = along(position, direction, distance);
    const blockers = nav.obstacles.filter(poly => blocksMovement(probe, poly, radius - epsilon));
    if (!nav.walkable.some(poly => hasWalkableClearance(probe, poly, radius - epsilon))) {
      blockers.push(...nav.walkable.filter(poly => hasWalkableClearance(previous, poly, radius - epsilon)));
    }
    let normal: Point2 | null = null;
    let mostInward = -1e-10;
    for (const polygon of blockers) {
      for (let j = 0; j < polygon.length; j++) {
        const closest = closestPointOnEdge(contact, polygon[j], polygon[(j + 1) % polygon.length]);
        const x = contact[0] - closest[0], z = contact[1] - closest[1];
        const separation = Math.hypot(x, z);
        if (separation === 0 || Math.abs(separation - radius) > 4 * epsilon) continue;
        const candidate: Point2 = [x / separation, z / separation];
        const inward = dot(direction, candidate);
        if (inward < mostInward) {
          normal = candidate;
          mostInward = inward;
        }
      }
    }
    return {distance, normal};
  }
  return null;
}

function clipAgainstContacts(delta: Point2, normals: Point2[]): Point2 {
  const allows = (candidate: Point2) => normals.every(normal => dot(candidate, normal) >= -1e-12);
  if (allows(delta)) return delta;

  let best: Point2 = [0, 0];
  let bestProgress = 0;
  for (const normal of normals) {
    const candidate = along(delta, normal, -dot(delta, normal));
    const progress = dot(candidate, delta);
    if (progress > bestProgress && allows(candidate)) {
      best = candidate;
      bestProgress = progress;
    }
  }
  return best;
}

export function moveWithinBounds(start: Point2, delta: Point2, nav: Navigation): Point2 {
  if ((delta[0] === 0 && delta[1] === 0) || !isWalkable(start, nav)) return [...start];
  const tolerance = clearanceTolerance(nav.radius);
  const epsilon = tolerance / 8;
  // Preserve starts already accepted within the existing clearance tolerance.
  const radius = hasClearance(start, nav, nav.radius - epsilon) ? nav.radius : nav.radius - tolerance;
  const travel = (position: Point2, direction: Point2, distance: number): Point2 => {
    const destination = along(position, direction, distance);
    if (isWalkable(destination, nav)) return destination;
    // Keep the valid side if rounding puts the computed contact just beyond it.
    let low = 0, high = distance;
    while (high - low > epsilon) {
      const middle = (low + high) / 2;
      if (middle === low || middle === high) break;
      if (isWalkable(along(position, direction, middle), nav)) low = middle;
      else high = middle;
    }
    return along(position, direction, low);
  };

  let position: Point2 = [...start];
  let remaining = delta;
  let beforeClip = delta;
  const normals: Point2[] = [];
  for (let impact = 0; impact < 4; impact++) {
    const length = Math.hypot(...remaining);
    if (length <= epsilon) break;
    const direction: Point2 = [remaining[0] / length, remaining[1] / length];
    const hit = sweepCircle(position, direction, length, nav, radius, epsilon);
    if (!hit) return travel(position, direction, length);

    position = travel(position, direction, hit.distance);
    if (!hit.normal) break;
    if (hit.distance > epsilon || normals.length === 0) {
      normals.length = 0;
      beforeClip = along([0, 0], direction, length - hit.distance);
    }
    normals.push(hit.normal);
    remaining = clipAgainstContacts(beforeClip, normals);
  }
  return position;
}
export function movementDelta(input: Point2, yaw: number, speed: number, dt: number): Point2 {
  const magnitude = Math.max(1, Math.hypot(...input));
  const x = input[0] / magnitude, z = input[1] / magnitude;
  const distance = speed * Math.min(Math.max(dt, 0), 0.1);
  return [(x * Math.cos(yaw) + z * Math.sin(yaw)) * distance, (z * Math.cos(yaw) - x * Math.sin(yaw)) * distance];
}

export function isSimplePolygon(points:Point2[]):boolean {
 if(points.length<3||new Set(points.map(p=>p.join(','))).size!==points.length)return false;
 const cross=(a:Point2,b:Point2,c:Point2)=>(b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]);
 const area=points.reduce((n,a,i)=>{const b=points[(i+1)%points.length];return n+a[0]*b[1]-b[0]*a[1];},0);
 if(Math.abs(area)<1e-8)return false;
 const intersects=(a:Point2,b:Point2,c:Point2,d:Point2)=>{
  const ab1=cross(a,b,c),ab2=cross(a,b,d),cd1=cross(c,d,a),cd2=cross(c,d,b);
  if(ab1*ab2<0&&cd1*cd2<0)return true;
  return [[c,a,b,ab1],[d,a,b,ab2],[a,c,d,cd1],[b,c,d,cd2]].some(([p,x,y,v])=>Math.abs(v as number)<1e-9&&edgeDistance(p as Point2,x as Point2,y as Point2)<1e-9);
 };
 for(let i=0;i<points.length;i++)for(let j=i+1;j<points.length;j++){
  if(j===i+1||(i===0&&j===points.length-1))continue;
  if(intersects(points[i],points[(i+1)%points.length],points[j],points[(j+1)%points.length]))return false;
 }
 return true;
}
