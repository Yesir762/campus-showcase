'use client';
import {useEffect,useRef,useState,type PointerEvent} from 'react';
import type {SplatViewer} from '@/lib/playcanvas-viewer';
import {isSimplePolygon,type Navigation,type Point2} from '@/lib/walk-geometry';

type AreaKind='walkable'|'obstacles';
type Tool='browse'|AreaKind;
type Selection={kind:AreaKind;index:number};
type VertexDrag={pointerId:number;area:Selection;index:number;source:Point2[];origin:Point2;preview:Point2[]};
type Props={
  viewer:SplatViewer;
  canvas:HTMLCanvasElement;
  value:Navigation;
  onChange:(value:Navigation)=>void;
  view:'top'|'oblique';
  onView:(view:'top'|'oblique')=>void;
  onWalk:()=>void;
  walkIssue:string|null;
};

export function NavigationCanvas({viewer,canvas,value,onChange,view,onView,onWalk,walkIssue}:Props){
  const [tool,setTool]=useState<Tool>('browse');
  const [pending,setPending]=useState<{kind:AreaKind;points:Point2[]}|null>(null);
  const [selected,setSelected]=useState<Selection|null>(null);
  const [dragPreview,setDragPreview]=useState<VertexDrag|null>(null);
  const [error,setError]=useState('');
  const drag=useRef<VertexDrag|null>(null);
  const overlay=useRef<SVGSVGElement>(null);

  const selectTool=(next:Tool)=>{
    setTool(next);
    setError('');
    if(next!=='browse')setSelected(null);
  };
  function ground(event:Pick<PointerEvent,'clientX'|'clientY'>){
    const rect=overlay.current?.getBoundingClientRect();
    if(!rect)return null;
    const x=event.clientX-rect.left;
    const y=event.clientY-rect.top;
    if(x<0||y<0||x>rect.width||y>rect.height)return null;
    return viewer.pickGround(x,y,value.floorY);
  }
  function addPoint(event:globalThis.PointerEvent){
    if(tool==='browse'||event.button!==0)return;
    const point=ground(event);
    if(!point){setError('此处看不到地面。请向下调整斜视角度，或切换到俯视。');return;}
    if(pending?.points.some(([x,z])=>Math.hypot(x-point[0],z-point[1])<.0001)){
      setError('此处已有顶点。画完后请点击「闭合区域」。');
      return;
    }
    setPending({kind:tool,points:[...(pending?.points??[]),point]});
    setError('');
  }
  // Observe the same canvas events as the viewer, without intercepting camera gestures.
  const onPoint=useRef(addPoint);
  onPoint.current=addPoint;
  useEffect(()=>{
    if(tool==='browse')return;
    let press:{id:number;x:number;y:number}|null=null;
    const cancel=()=>{press=null;};
    const down=(event:globalThis.PointerEvent)=>{
      press=event.isPrimary&&event.button===0&&!event.shiftKey
        ?{id:event.pointerId,x:event.clientX,y:event.clientY}:null;
    };
    const movedTooFar=(event:globalThis.PointerEvent)=>
      !!press&&Math.hypot(event.clientX-press.x,event.clientY-press.y)>4;
    const move=(event:globalThis.PointerEvent)=>{
      if(press?.id===event.pointerId&&(event.shiftKey||movedTooFar(event)))cancel();
    };
    const up=(event:globalThis.PointerEvent)=>{
      if(press?.id!==event.pointerId)return;
      const click=event.button===0&&!event.shiftKey&&!movedTooFar(event);
      cancel();
      if(click)onPoint.current(event);
    };
    canvas.classList.add('ad-nav-drawing');
    canvas.addEventListener('pointerdown',down);
    canvas.addEventListener('pointermove',move);
    canvas.addEventListener('pointerup',up);
    canvas.addEventListener('pointercancel',cancel);
    canvas.addEventListener('lostpointercapture',cancel);
    canvas.addEventListener('wheel',cancel);
    return()=>{
      canvas.classList.remove('ad-nav-drawing');
      canvas.removeEventListener('pointerdown',down);
      canvas.removeEventListener('pointermove',move);
      canvas.removeEventListener('pointerup',up);
      canvas.removeEventListener('pointercancel',cancel);
      canvas.removeEventListener('lostpointercapture',cancel);
      canvas.removeEventListener('wheel',cancel);
    };
  },[canvas,tool]);
  function closeArea(){
    if(!pending)return;
    if(!isSimplePolygon(pending.points)){setError('区域不能自交、重复或退化，请撤销顶点后调整。');return;}
    onChange({...value,[pending.kind]:[...value[pending.kind],pending.points]});
    setSelected({kind:pending.kind,index:value[pending.kind].length});
    setPending(null);
    selectTool('browse');
  }
  function startDrag(event:PointerEvent<SVGCircleElement>,area:Selection,index:number,source:Point2[]){
    if(event.button!==0||!overlay.current)return;
    const origin=ground(event);
    if(!origin)return;
    event.preventDefault();
    event.stopPropagation();
    viewer.stopMotion();
    overlay.current.setPointerCapture(event.pointerId);
    drag.current={pointerId:event.pointerId,area,index,source,origin,preview:source};
    setError('');
  }
  function moveVertex(current:VertexDrag,point:Point2):Point2[]{
    const original=current.source[current.index];
    const moved:Point2=[original[0]+point[0]-current.origin[0],original[1]+point[1]-current.origin[1]];
    return current.source.map((vertex,i)=>i===current.index?moved:vertex);
  }
  function updateDrag(event:PointerEvent<SVGSVGElement>){
    const current=drag.current;
    if(!current||current.pointerId!==event.pointerId)return;
    const point=ground(event);
    if(!point)return;
    current.preview=moveVertex(current,point);
    setDragPreview({...current});
  }
  function endDrag(event:PointerEvent<SVGSVGElement>,cancel=false){
    const current=drag.current;
    if(!current||current.pointerId!==event.pointerId)return;
    drag.current=null;
    setDragPreview(null);
    if(cancel||value[current.area.kind][current.area.index]!==current.source)return;
    const point=ground(event);
    if(!point){setError('无法将这个位置投影到地面，原顶点已保留。');return;}
    if(Math.hypot(point[0]-current.origin[0],point[1]-current.origin[1])<.0001)return;
    const updated=moveVertex(current,point);
    if(!isSimplePolygon(updated)){setError('调整后区域无效，原顶点已保留。');return;}
    onChange({...value,[current.area.kind]:value[current.area.kind].map((area,i)=>i===current.area.index?updated:area)});
  }

  const project=([x,z]:Point2)=>viewer.project([x,value.floorY,z]);
  const draftPoints=(pending?.points??[]).map(project);
  const selection=tool==='browse'&&selected&&value[selected.kind][selected.index];
  const points=dragPreview?.preview??selection;
  return <>
    <svg ref={overlay} className="ad-overlay ad-nav-overlay" aria-label="模型地面区域绘制画布"
      onPointerMove={updateDrag} onPointerUp={endDrag}
      onPointerCancel={event=>endDrag(event,true)} onLostPointerCapture={event=>endDrag(event,true)}>
      {(['walkable','obstacles'] as const).flatMap(kind=>value[kind].map((source,index)=>{
        const active=selected?.kind===kind&&selected.index===index;
        const shape=active&&dragPreview?dragPreview.preview:source;
        const outline=viewer.projectGroundPolygon(shape,value.floorY);
        if(outline.length<3)return null;
        return <polygon key={kind+index} className="ad-nav-area" data-kind={kind} data-selected={active}
          points={outline.map(point=>point.join(',')).join(' ')}
          pointerEvents={tool==='browse'?'stroke':'none'}
          onClick={()=>setSelected({kind,index})}>
          <title>{kind==='walkable'?'行走区':'障碍区'} {index+1}</title>
        </polygon>;
      }))}
      {draftPoints.slice(1).map((next,i)=>{
        const previous=draftPoints[i];
        if(!previous.visible||!next.visible)return null;
        return <line className="ad-nav-draft" key={i} x1={previous.x} y1={previous.y} x2={next.x} y2={next.y}/>;
      })}
      {draftPoints.map((p,i)=>p.visible&&<circle key={i} className="ad-nav-draft-dot" cx={p.x} cy={p.y} r={4}/>)}
      {points&&selected&&points.map((point,i)=>{
        const p=project(point);
        if(!p.visible||!selection)return null;
        return <circle key={i} className="ad-nav-vertex" cx={p.x} cy={p.y} r={7}
          onPointerDown={event=>startDrag(event,selected,i,selection)}><title>拖动顶点 {i+1}</title></circle>;
      })}
    </svg>
    <div className="ad-nav-tools" aria-label="行走区编辑工具">
      <div className="ad-inline">
        <button type="button" aria-pressed={view==='top'} onClick={()=>onView('top')}>俯视</button>
        <button type="button" aria-pressed={view==='oblique'} onClick={()=>onView('oblique')}>室内斜视</button>
        <button type="button" aria-pressed={tool==='browse'} onClick={()=>selectTool('browse')}>浏览</button>
        <button type="button" disabled={!!pending&&pending.kind!=='walkable'} aria-pressed={tool==='walkable'} onClick={()=>selectTool('walkable')}>绘制行走区</button>
        <button type="button" disabled={!!pending&&pending.kind!=='obstacles'} aria-pressed={tool==='obstacles'} onClick={()=>selectTool('obstacles')}>绘制障碍</button>
        <button type="button" disabled={!!pending} onClick={onWalk}>试走</button>
      </div>
      {pending&&<div className="ad-inline">
        <span>{pending.points.length} 个顶点</span>
        <button type="button" onClick={()=>{const points=pending.points.slice(0,-1);setPending(points.length?{...pending,points}:null);setError('');}}>撤销顶点</button>
        <button type="button" onClick={()=>{setPending(null);setError('');}}>取消绘制</button>
        <button type="button" disabled={pending.points.length<3} onClick={closeArea}>闭合区域</button>
      </div>}
      {error?<small role="alert">{error}</small>:<small>{walkIssue??(tool==='browse'
        ?'拖动浏览 · 滚轮缩放 · 点击轮廓后可拖动顶点'
        :'单击地面添加顶点 · 拖动调整视角 · 滚轮缩放')}</small>}
    </div>
  </>;
}
