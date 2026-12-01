export type ProjectedMarker = {placeId:string;x:number;y:number;distance:number;visible:boolean};
import {createWalkController} from './walk-controller';
import type {Navigation,Point2} from './walk-geometry';
import {clipGroundPolygon,intersectGround} from './ground-projection';
export type ViewerProgress = { phase: 'download' | 'parse' | 'ready'; percent?: number };
export type ViewerMetrics = { loadSeconds: number; medianFps: number; elapsedSeconds: number; resolutionReduced: boolean; suggestFallback: boolean; camera: Vec3; target: Vec3 };
type Vec3 = [number, number, number];
export type ViewerScene = {
  url: string;
  transform: { position: Vec3; rotation: Vec3; scale: Vec3 };
  initial: { camera: Vec3; target: Vec3 };
  minDistance: number;
  maxDistance: number;
  fov: number;
  panMin: Vec3;
  panMax: Vec3;
  streamed: boolean;
  splatBudget: number;
  maxPixelRatio?: number;
  mode?: "orbit" | "walk";
  navigation?: Navigation;
  markers?: {placeId:string;position:Vec3;enabled?:boolean;minDistance?:number;maxDistance?:number}[];
  onCamera?: (state:{camera:Vec3;target:Vec3})=>void;
  onMarkers?: (markers:ProjectedMarker[])=>void;
  onMetrics?: (metrics: ViewerMetrics) => void;
  onError?: (message: string) => void;
  signal?: AbortSignal;
};
export type SplatViewer = {
  getCamera(): {camera:Vec3;target:Vec3};
  setMarkers(markers:NonNullable<ViewerScene['markers']>):void;
  setTransform(transform:ViewerScene['transform']):void;
  setCameraOptions(options:Pick<ViewerScene,'fov'|'minDistance'|'maxDistance'|'panMin'|'panMax'>):void;
  project(position:Vec3):{x:number;y:number;visible:boolean};
  setFloorView(view:'top'|'oblique',floorY:number,points:Point2[],entry:ViewerScene['initial']):void;
  pickGround(x:number,y:number,floorY:number):Point2|null;
  projectGroundPolygon(points:Point2[],floorY:number):Point2[];
  goToView(camera: Vec3, target: Vec3): void;
  setQuality(scale: number): void;
  stopMotion(): void;
  setMove(x:number,z:number): void;
  setPaused(paused:boolean): void;
  destroy(): void;
};

export async function createSplatViewer(canvas: HTMLCanvasElement, scene: ViewerScene, onProgress: (progress: ViewerProgress) => void): Promise<SplatViewer> {
  if(scene.mode==='walk'&&!scene.navigation?.calibrated) throw Error('室内区域未校准');
  const startedAt = performance.now();
  const pc = await import('playcanvas');
  if (scene.signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
  const app = new pc.Application(canvas, { graphicsDeviceOptions: { antialias: false, deviceTypes: ['webgl2'] } });
  app.setCanvasFillMode(pc.FILLMODE_NONE);
  app.setCanvasResolution(pc.RESOLUTION_AUTO);
  app.graphicsDevice.maxPixelRatio = Math.min(window.devicePixelRatio, scene.maxPixelRatio ?? 1.5);
  app.scene.gsplat.splatBudget = scene.splatBudget;
  app.scene.gsplat.lodMode = pc.GSPLAT_LODMODE_DISTANCE;
  const camera = new pc.Entity('Campus camera');
  camera.addComponent('camera', { clearColor: new pc.Color(0.91, 0.945, 0.975), nearClip: 0.05, farClip: 1000, fov: scene.fov });
  app.root.addChild(camera);
  const target = new pc.Vec3(...scene.initial.target);
  const desired = new pc.Vec3(...scene.initial.camera);
  camera.setPosition(desired);
  camera.lookAt(target);
  let yaw = 0, pitch = 0, distance = 1, topDown = false;
  const topUp = new pc.Vec3(0,0,-1);
  const syncOrbit = () => {
    const offset = desired.clone().sub(target);
    distance = offset.length();
    yaw = Math.atan2(offset.x, offset.z);
    pitch = Math.asin(offset.y / Math.max(distance, 0.0001));
  };
  syncOrbit();
  const applyOrbit = () => desired.set(target.x + distance * Math.sin(yaw) * Math.cos(pitch), target.y + distance * Math.sin(pitch), target.z + distance * Math.cos(yaw) * Math.cos(pitch));
  const zoom = (factor: number) => {
    if(topDown){
      const lens=camera.camera!;
      lens.orthoHeight=Math.max(.1,Math.min(500,lens.orthoHeight*factor));
      return;
    }
    distance = Math.max(scene.minDistance, Math.min(scene.maxDistance, distance * factor)); applyOrbit(); };
  const pan = (dx: number, dy: number) => {
    if(topDown){
      const units=2*camera.camera!.orthoHeight/Math.max(1,canvas.clientHeight);
      const offset=new pc.Vec3(-dx*units,0,-dy*units);
      target.add(offset);
      desired.add(offset);
      return;
    }
    const offset = camera.right.clone().mulScalar(-dx * distance * 0.0015).add(camera.up.clone().mulScalar(dy * distance * 0.0015));
    target.add(offset);
    target.x = Math.max(scene.panMin[0], Math.min(scene.panMax[0], target.x));
    target.y = Math.max(scene.panMin[1], Math.min(scene.panMax[1], target.y));
    target.z = Math.max(scene.panMin[2], Math.min(scene.panMax[2], target.z));
    applyOrbit();
  };
  const walk=scene.mode==='walk'&&scene.navigation?createWalkController(canvas,scene.navigation,scene.initial):null;
  const pointers = new Map<number, { x: number; y: number }>();
  const pointerDown = (e: PointerEvent) => { canvas.focus(); pointers.set(e.pointerId, { x: e.clientX, y: e.clientY }); canvas.setPointerCapture(e.pointerId); syncOrbit(); };
  const pointerMove = (e: PointerEvent) => {
    const previous = pointers.get(e.pointerId);
    if (!previous) return;
    const next = { x: e.clientX, y: e.clientY };
    if (pointers.size === 2) {
      const other = [...pointers.entries()].find(([id]) => id !== e.pointerId)![1];
      const before = Math.hypot(previous.x - other.x, previous.y - other.y);
      const after = Math.hypot(next.x - other.x, next.y - other.y);
      if (after > 0) zoom(before / after);
      pan((next.x - previous.x) / 2, (next.y - previous.y) / 2);
    } else if (topDown || e.buttons === 2 || e.shiftKey) pan(next.x - previous.x, next.y - previous.y);
    else {
      yaw -= (next.x - previous.x) * 0.004;
      pitch = Math.max(0.03, Math.min(1.48, pitch + (next.y - previous.y) * 0.004));
      applyOrbit();
    }
    pointers.set(e.pointerId, next);
  };
  const pointerUp = (e: PointerEvent) => { pointers.delete(e.pointerId); };
  const wheel = (e: WheelEvent) => { e.preventDefault(); zoom(Math.exp(e.deltaY * 0.001)); };
  const contextMenu = (e: Event) => e.preventDefault();
  const keyDown = (e: KeyboardEvent) => {
    if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', '+', '-', '='].includes(e.key)) e.preventDefault();
    if(topDown){
      if(e.key==='ArrowLeft')pan(28,0);
      if(e.key==='ArrowRight')pan(-28,0);
      if(e.key==='ArrowUp')pan(0,28);
      if(e.key==='ArrowDown')pan(0,-28);
      if(e.key==='+'||e.key==='=')zoom(.9);
      if(e.key==='-')zoom(1.1);
      return;
    }
    if (e.key === 'ArrowLeft') yaw += 0.1;
    if (e.key === 'ArrowRight') yaw -= 0.1;
    if (e.key === 'ArrowUp') pitch = Math.min(1.48, pitch + 0.08);
    if (e.key === 'ArrowDown') pitch = Math.max(0.03, pitch - 0.08);
    if (e.key === '+' || e.key === '=') zoom(0.9);
    if (e.key === '-') zoom(1.1);
    applyOrbit();
  };
  const resize = () => {
    const rect = canvas.parentElement!.getBoundingClientRect();
    app.resizeCanvas(rect.width, rect.height);
    canvas.style.width = '100%'; canvas.style.height = '100%';
  };
  const observer = new ResizeObserver(resize);
  observer.observe(canvas.parentElement!);
  resize();
  if(!walk){
  canvas.addEventListener('pointerdown', pointerDown);
  canvas.addEventListener('pointermove', pointerMove);
  canvas.addEventListener('pointerup', pointerUp);
  canvas.addEventListener('pointercancel', pointerUp);
  canvas.addEventListener('wheel', wheel, { passive: false });
  canvas.addEventListener('contextmenu', contextMenu);
  canvas.addEventListener('keydown', keyDown);
  }
  let destroyed = false;
  let readyAt = 0, lowSeconds = 0, resolutionReduced = false, suggestFallback = false, lastMetricsAt = 0;
  const frameRates: { at: number; fps: number }[] = [];
  const destroy = () => {
    if (destroyed) return;
    destroyed = true;
    observer.disconnect();
    walk?.destroy();
    canvas.removeEventListener('pointerdown', pointerDown);
    canvas.removeEventListener('pointermove', pointerMove);
    canvas.removeEventListener('pointerup', pointerUp);
    canvas.removeEventListener('pointercancel', pointerUp);
    canvas.removeEventListener('wheel', wheel);
    canvas.removeEventListener('contextmenu', contextMenu);
    canvas.removeEventListener('keydown', keyDown);
    scene.signal?.removeEventListener('abort', destroy);
    app.assets.off('error', streamError);
    app.destroy();
  };
  scene.signal?.addEventListener('abort', destroy, { once: true });
  const streamError = (error: string, asset: { file?: { url: string } }) => {
    if (scene.streamed && readyAt && asset?.file?.url.includes(scene.url.slice(0, scene.url.lastIndexOf('/')))) scene.onError?.(`分块资源加载失败：${error}`);
  };
  app.assets.on('error', streamError);
  app.on('update', (dt: number) => {
    const position = camera.getPosition().clone();
    if(walk){const state=walk.update(readyAt?dt:0);position.set(...state.camera);target.set(...state.target);}
    else if(topDown)position.copy(desired);
    else position.lerp(position, desired, 1 - Math.pow(0.002, dt));
    camera.setPosition(position); camera.lookAt(target,topDown?topUp:pc.Vec3.UP);
    if(scene.markers?.length && scene.onMarkers){
      const width=canvas.clientWidth,height=canvas.clientHeight;
      scene.onMarkers(scene.markers.map(marker => {
        const world = new pc.Vec3(...marker.position);
        const screen = camera.camera!.worldToScreen(world);
        const distance = world.distance(position);
        const visible = marker.enabled !== false
          && distance >= (marker.minDistance ?? 0) && distance <= (marker.maxDistance ?? Infinity)
          && world.sub(position).dot(camera.forward) > 0
          && screen.x >= 0 && screen.y >= 0 && screen.x <= width && screen.y <= height;
        return {placeId:marker.placeId,x:screen.x,y:screen.y,distance,visible};
      }));
    }
    scene.onCamera?.({camera:[position.x,position.y,position.z],target:[target.x,target.y,target.z]});
    if (!readyAt || document.hidden || dt <= 0) { lowSeconds = 0; return; }
    const now = performance.now();
    frameRates.push({ at: now, fps: 1 / dt });
    while (frameRates.length && frameRates[0].at < now - 60000) frameRates.shift();
    lowSeconds = dt > 0.05 ? lowSeconds + dt : 0;
    if (lowSeconds >= 10) {
      lowSeconds = 0;
      if (!resolutionReduced) { resolutionReduced = true; app.graphicsDevice.maxPixelRatio = 0.75; resize(); }
      else suggestFallback = true;
    }
    if (now - lastMetricsAt > 1000) {
      lastMetricsAt = now;
      const sorted = frameRates.map(f => f.fps).sort((a, b) => a - b);
      scene.onMetrics?.({ loadSeconds: (readyAt - startedAt) / 1000, medianFps: sorted[Math.floor(sorted.length / 2)], elapsedSeconds: (now - readyAt) / 1000, resolutionReduced, suggestFallback, camera: [position.x, position.y, position.z], target: [target.x, target.y, target.z] });
    }
  });
  app.start();
  try {
    const asset = new pc.Asset('Yujiatou campus', 'gsplat', { url: scene.url });
    asset.on('progress', (received: number, total: number) => {
      const complete = total > 0 && received >= total;
      onProgress({ phase: complete ? 'parse' : 'download', percent: !complete && total > 0 ? Math.min(100, Math.round(received / total * 100)) : undefined });
    });
    app.assets.add(asset);
    await new Promise<void>((resolve, reject) => {
      const cleanup = () => { clearTimeout(timeout); scene.signal?.removeEventListener('abort', abort); asset.off('load', loaded); asset.off('error', failed); };
      const abort = () => { cleanup(); reject(new DOMException('Cancelled', 'AbortError')); };
      const loaded = () => { cleanup(); resolve(); };
      const failed = (error: unknown) => { cleanup(); reject(new Error(String(error))); };
      const timeout = window.setTimeout(() => { cleanup(); reject(new Error('模型下载超时，请检查网络后重试')); }, 120000);
      scene.signal?.addEventListener('abort', abort, { once: true });
      asset.once('load', loaded); asset.once('error', failed);
      app.assets.load(asset);
    });
    if (destroyed) throw new DOMException('Cancelled', 'AbortError');
    onProgress({ phase: 'parse' });
    const splat = new pc.Entity('Yujiatou campus splat');
    splat.setPosition(...scene.transform.position);
    splat.setEulerAngles(...scene.transform.rotation);
    splat.setLocalScale(...scene.transform.scale);
    splat.addComponent('gsplat', { asset, unified: true, ...(scene.streamed ? { lodRangeMin: 2, lodRangeMax: 2 } : {}) });
    await new Promise<void>((resolve, reject) => {
      const cleanup = () => {
        clearTimeout(timeout);
        scene.signal?.removeEventListener('abort', abort);
        app.scene.off('gsplat:sorted', sorted);
        app.off('postrender', rendered);
      };
      const abort = () => { cleanup(); reject(new DOMException('Cancelled', 'AbortError')); };
      const rendered = () => {
        if (scene.streamed && app.stats.frame.gsplats <= 0) { app.once('postrender', rendered); return; }
        cleanup(); resolve();
      };
      const sorted = () => app.once('postrender', rendered);
      const timeout = window.setTimeout(() => { cleanup(); reject(new Error('模型场景准备超时，请重试')); }, 60000);
      scene.signal?.addEventListener('abort', abort, { once: true });
      app.scene.once('gsplat:sorted', sorted);
      app.root.addChild(splat);
    });
    if (destroyed) throw new DOMException('Cancelled', 'AbortError');
    readyAt = performance.now();
    // Make the overview interactive using the light tier, then refine nearby regions.
    if (scene.streamed && splat.gsplat) { splat.gsplat.lodRangeMin = 0; splat.gsplat.lodRangeMax = 2; }
    onProgress({ phase: 'ready', percent: 100 });
    return {
      getCamera(){const p=camera.getPosition();return {camera:[p.x,p.y,p.z],target:[target.x,target.y,target.z]};},
      setMarkers(markers){scene.markers=markers;},
      setTransform(t){splat.setPosition(...t.position);splat.setEulerAngles(...t.rotation);splat.setLocalScale(...t.scale);},
      setCameraOptions(o){Object.assign(scene,o);camera.camera!.fov=o.fov;},
      project(p){const v=new pc.Vec3(...p),screen=camera.camera!.worldToScreen(v);return {x:screen.x,y:screen.y,visible:v.clone().sub(camera.getPosition()).dot(camera.forward)>0};},
      setFloorView(view,floorY,points,entry){
        if(walk)return;
        pointers.clear();
        topDown=view==='top';
        const lens=camera.camera!;
        lens.projection=topDown?pc.PROJECTION_ORTHOGRAPHIC:pc.PROJECTION_PERSPECTIVE;
        if(topDown){
          const localBox=splat.gsplat?.customAabb;
          const worldBox=localBox?new pc.BoundingBox():null;
          if(worldBox&&localBox)worldBox.setFromTransformedAabb(localBox,splat.getWorldTransform());
          const min=worldBox?.getMin(),max=worldBox?.getMax();
          const frame=points.length?points:min&&max?[[min.x,min.z],[max.x,max.z]]:[];
          const x=frame.map(point=>point[0]),z=frame.map(point=>point[1]);
          const cx=frame.length?(Math.min(...x)+Math.max(...x))/2:entry.target[0];
          const cz=frame.length?(Math.min(...z)+Math.max(...z))/2:entry.target[2];
          const aspect=Math.max(.1,canvas.clientWidth/Math.max(1,canvas.clientHeight));
          const halfHeight=frame.length?Math.max((Math.max(...x)-Math.min(...x))/aspect,Math.max(...z)-Math.min(...z))/2:5;
          lens.orthoHeight=Math.max(1,halfHeight*1.2);
          target.set(cx,floorY,cz);
          desired.set(cx,Math.max(floorY+10,(max?.y??floorY)+2),cz);
        }else{
          const dx=entry.target[0]-entry.camera[0],dz=entry.target[2]-entry.camera[2];
          const length=Math.hypot(dx,dz);
          const ahead=Math.max(1,(entry.camera[1]-floorY)*2);
          desired.set(...entry.camera);
          target.set(entry.camera[0]+(length?dx/length:0)*ahead,floorY,entry.camera[2]+(length?dz/length:-1)*ahead);
        }
        syncOrbit();
        camera.setPosition(desired);
        camera.lookAt(target,topDown?topUp:pc.Vec3.UP);
      },
      pickGround(x,y,floorY){
        const lens=camera.camera!;
        const start=lens.screenToWorld(x,y,lens.nearClip);
        const end=lens.screenToWorld(x,y,lens.farClip);
        return intersectGround([start.x,start.y,start.z],[end.x,end.y,end.z],floorY);
      },
      projectGroundPolygon(points,floorY){
        const lens=camera.camera!,origin=camera.getPosition(),forward=camera.forward;
        const visible=clipGroundPolygon(points,([x,z])=>new pc.Vec3(x,floorY,z).sub(origin).dot(forward),lens.nearClip+.001);
        return visible.map(([x,z])=>{const p=lens.worldToScreen(new pc.Vec3(x,floorY,z));return [p.x,p.y];});
      },
      goToView(position, nextTarget) { if(walk) walk.goToView(position,nextTarget); else {desired.set(...position); target.set(...nextTarget); syncOrbit();} },
      stopMotion(){walk?.stop();pointers.clear();if(!walk){desired.copy(camera.getPosition());syncOrbit();}},
      setMove(x,z){walk?.setMove(x,z);},
      setPaused(value){walk?.setPaused(value);},
      setQuality(scale) { app.graphicsDevice.maxPixelRatio = Math.max(0.5, Math.min(1.5, scale)); resize(); },
      destroy,
    };
  } catch (error) { destroy(); throw error; }
}
