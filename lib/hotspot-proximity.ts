// Scene distances use the same coordinates as hotspot placement.
export function hotspotProximity(distance: number, indoor: boolean): number {
  const [near, far] = indoor ? [1.5, 6] : [4, 14];
  const proximity = Math.max(0, Math.min(1, (far - distance) / (far - near)));
  return proximity * proximity * (3 - 2 * proximity);
}
