'use client';
import {useEffect,useRef,useState} from 'react';
import {defaultDesktopModel} from '@/lib/published-model-sync';
import {walkPreviewIssue,type SceneBindings,type SceneDefinition,type SceneVersion} from '@/lib/scene-schema';
import {NavigationCanvas} from './navigation-canvas';
import {HotspotOverlay} from './hotspot-overlay';
import type {Navigation} from '@/lib/walk-geometry';
import {WalkJoystick} from '@/components/walk-joystick';
import {createSplatViewer,type SplatViewer} from '@/lib/playcanvas-viewer';
type Vec3=[number,number,number];
const emptyNavigation:Navigation={calibrated:false,floorY:0,eyeHeight:1.6,radius:.25,speed:1.2,walkable:[],obstacles:[]};
export function EditorCanvas({mode,binding,version,selected,dirty,navigationEditing=false,onNavigationChange,onReady,onPosition}:{navigationEditing?:boolean;onNavigationChange:(value:Navigation)=>void;mode:SceneDefinition['mode'];binding:SceneBindings|null;version:SceneVersion|null;selected:string|null;dirty:boolean;onReady:(v:SplatViewer|null)=>void;onPosition:(position:Vec3)=>void}){
 const canvas=useRef<HTMLCanvasElement>(null),viewer=useRef<SplatViewer|null>(null),abort=useRef<AbortController|null>(null),bindingRef=useRef(binding),versionRef=useRef(version),readyRef=useRef(onReady);bindingRef.current=binding;versionRef.current=version;readyRef.current=onReady;
 const [state,setState]=useState('idle'),[message,setMessage]=useState(''),[tick,setTick]=useState(0);const last=useRef(0);
 useEffect(()=>()=>{abort.current?.abort();viewer.current?.destroy();readyRef.current(null);},[]);
 const desktop=version?defaultDesktopModel(version):null;
 const walkIssue=walkPreviewIssue(mode,binding);
 const navigation=binding?.navigation??emptyNavigation;
 const [floorView,setFloorView]=useState<'top'|'oblique'>('top');
 const [floorNotice,setFloorNotice]=useState('');
 const navigationKey=mode==='walk'&&!navigationEditing?JSON.stringify(binding?.navigation):undefined;
 const trialConfig=JSON.stringify(binding?.navigation);
 const entryKey=mode==='walk'?JSON.stringify(binding?.views.find(view=>view.id===binding.camera.initialViewId)):undefined;
 const [loadedMode,setLoadedMode]=useState<SceneDefinition['mode']>(mode);
 const requestedMode=navigationEditing||walkIssue?'orbit':mode;
 const activeMode=useRef<SceneDefinition['mode']>(requestedMode);
 function applyFloorView(instance:SplatViewer,view:'top'|'oblique',b:SceneBindings){
  const nav=b.navigation??emptyNavigation;
  const entry=b.views.find(item=>item.id===b.camera.initialViewId)??b.views[0];
  instance.setFloorView(view,nav.floorY,[...nav.walkable,...nav.obstacles].flat(),entry);
 }
 function chooseFloorView(view:'top'|'oblique'){
  setFloorView(view);
  if(viewer.current&&binding)applyFloorView(viewer.current,view,binding);
  setTick(value=>value+1);
 }
 const walking=loadedMode==='walk'&&state==='ready';
 const hint=walking?'WASD 行走 · 拖动观察 · 方向键转向':'拖动旋转 · 右键平移 · 滚轮缩放';
 useEffect(()=>{abort.current?.abort();viewer.current?.destroy();viewer.current=null;readyRef.current(null);setState('idle');},[desktop?.url,desktop?.format,mode,navigationKey,entryKey]);
 useEffect(()=>{if(binding&&viewer.current){viewer.current.setMarkers(binding.markers);viewer.current.setTransform(binding.transform);viewer.current.setCameraOptions(binding.camera);}},[binding]);
 useEffect(()=>{
  if(!navigationEditing)return;
  if(activeMode.current==='walk'){
   abort.current?.abort();viewer.current?.destroy();viewer.current=null;readyRef.current(null);setState('idle');
  }
 },[trialConfig]);
 useEffect(()=>{
  if(navigationEditing&&loadedMode==='orbit'&&viewer.current&&binding)applyFloorView(viewer.current,floorView,binding);
 },[navigation.floorY]);
 const load=async(calibration=false,trial=false)=>{
  if(trial&&walkIssue){setFloorNotice(walkIssue);return;}
  if(!navigationEditing&&walkIssue&&!calibration)return;
  const nextMode=trial?'walk':requestedMode;
  activeMode.current=nextMode;
  setFloorNotice('');
  if(!canvas.current||!bindingRef.current||!versionRef.current)return;abort.current?.abort();viewer.current?.destroy();viewer.current=null;readyRef.current(null);const controller=new AbortController();abort.current=controller;setState('loading');setMessage('正在下载与准备模型');
  try{const b=bindingRef.current,v=versionRef.current;const initial=b.views.find(x=>x.id===b.camera.initialViewId)??b.views[0];
   const model=defaultDesktopModel(v);
   const instance=await createSplatViewer(canvas.current,{url:model.url,streamed:model.format==='streamed-sog',transform:b.transform,initial,...b.camera,mode:nextMode,navigation:b.navigation,markers:b.markers,signal:controller.signal,onCamera:()=>{if(performance.now()-last.current>(navigationEditing?32:100)){last.current=performance.now();setTick(x=>x+1);}},onError:m=>{setMessage(m);setState('error');}},p=>setMessage(p.phase==='download'?`下载模型${p.percent===undefined?'':` ${p.percent}%`}`:p.phase==='parse'?'解析模型':'已就绪'));
   if(controller.signal.aborted){instance.destroy();return;}
   const latest=bindingRef.current;
   if(latest&&latest!==b){
    instance.setMarkers(latest.markers);
    instance.setTransform(latest.transform);
    instance.setCameraOptions(latest.camera);
   }
   if(navigationEditing&&nextMode==='orbit')applyFloorView(instance,floorView,latest??b);
   viewer.current=instance;
   readyRef.current(instance);
   setLoadedMode(nextMode);
   setState('ready');
   if(trial)canvas.current?.focus({preventScroll:true});
  }catch(error){
   if(controller.signal.aborted)return;
   const message=error instanceof Error?error.message:String(error);
   if(/dynamically imported module|error loading dynamically imported|importing a module script failed|unable to preload css|loading chunk .*failed/i.test(message)){
    setState('script-error');
    setMessage('三维预览组件未能加载。可重试，或刷新后台重新获取组件。');
   }else{
    setState('error');
    setMessage(message);
   }
  }
 };
 const marker=binding?.markers.find(item=>item.placeId===selected);
 return <div className="ad-stage" data-tick={tick}><canvas ref={canvas} tabIndex={0} aria-label={`模型编辑画布，${hint}`}/>{state!=='ready'&&<div className="ad-stage-gate"><span className="ad-orbit">◎</span><h2>{!version?'为场景添加模型':state==='loading'?'正在准备三维空间':'三维编辑预览'}</h2><p>{state==='idle'?(navigationEditing?'载入模型后，可直接在地面上画行走区和障碍。':version&&walkIssue?walkIssue:'载入后调整视角、放置热点；修改先保存在草稿中。'):message}</p>{state==='script-error'?<>
  <button type="button" onClick={()=>load(Boolean(walkIssue))}>重试载入模型</button>
  {dirty?<p>若需要刷新，请先点击右上角「保存草稿」。</p>:<button type="button" className="ad-primary" onClick={()=>window.location.reload()}>刷新后台</button>}
 </>:version&&state!=='loading'&&<button type="button" className="ad-primary" onClick={()=>load(Boolean(walkIssue))}>{state==='error'?'重新载入':navigationEditing?'载入模型':walkIssue?'载入校准视图':'载入模型'}</button>}</div>}
 {state==='ready'&&navigationEditing&&!walking&&viewer.current&&canvas.current&&
  <NavigationCanvas key={navigation.floorY} canvas={canvas.current} viewer={viewer.current} value={navigation} onChange={onNavigationChange}
    view={floorView} onView={chooseFloorView} onWalk={()=>load(false,true)} walkIssue={floorNotice||null}/>}
 {state==='ready'&&(!navigationEditing||walking)&&<><div className="ad-canvas-hint">{hint}<span>{walking?'编辑模式：室内行走':mode==='walk'?'编辑模式：校准视图':'编辑模式：旋转浏览'}</span></div>
  {viewer.current&&binding&&<HotspotOverlay key={marker?JSON.stringify([marker.placeId,marker.position]):undefined}
    viewer={viewer.current} markers={binding.markers} marker={marker} onPosition={onPosition}/>}{walking&&<WalkJoystick onMove={(x,z)=>viewer.current?.setMove(x,z)}/>}<button className="ad-reload" onClick={()=>load(Boolean(walkIssue))}>{navigationEditing?'结束试走':'重新载入预览'}</button></>}
 </div>;
}
