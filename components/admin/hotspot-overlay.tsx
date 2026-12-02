'use client';

import {useCallback, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent} from 'react';
import type {SplatViewer} from '@/lib/playcanvas-viewer';
import type {SceneBindings} from '@/lib/scene-schema';

type Marker = SceneBindings['markers'][number];
type Position = Marker['position'];
type Axis = 0 | 1 | 2;
type Point = {x:number; y:number};
type Grip = {axis:Axis; x:number; y:number; length:number; ux:number; uy:number; enabled:boolean};
type Drag = {
  pointerId:number;
  axis:Axis;
  origin:Position;
  start:Point;
  next:Point;
  ux:number;
  uy:number;
  unitsPerPixel:number;
  frame:number|null;
  surface:SVGSVGElement;
};

const axes = [
  {axis:0, name:'X', color:'#d94753'},
  {axis:1, name:'Y', color:'#218158'},
  {axis:2, name:'Z', color:'#3275ce'},
] as const;
const dragThreshold = 2;

function positionAt(drag:Drag, point:Point):Position {
  const distance = (point.x - drag.start.x) * drag.ux + (point.y - drag.start.y) * drag.uy;
  const position:Position = [...drag.origin];
  if (Math.abs(distance) >= dragThreshold) position[drag.axis] += distance * drag.unitsPerPixel;
  return position;
}

function release(drag:Drag, viewer:SplatViewer) {
  if (drag.frame !== null) cancelAnimationFrame(drag.frame);
  if (drag.surface.hasPointerCapture(drag.pointerId)) drag.surface.releasePointerCapture(drag.pointerId);
  viewer.setPaused(false);
}

export function HotspotOverlay({viewer, markers, marker, onPosition}:{
  viewer:SplatViewer;
  markers:Marker[];
  marker:Marker|undefined;
  onPosition:(position:Position)=>void;
}) {
  const surface = useRef<SVGSVGElement>(null);
  const drag = useRef<Drag|null>(null);
  const [preview, setPreview] = useState<Position|null>(null);
  const [activeAxis, setActiveAxis] = useState<Axis|null>(null);

  const stop = useCallback(() => {
    const current = drag.current;
    if (!current) return null;
    drag.current = null;
    release(current, viewer);
    setPreview(null);
    setActiveAxis(null);
    return current;
  }, [viewer]);

  useLayoutEffect(() => {
    function keyDown(event:KeyboardEvent) {
      if (event.key !== 'Escape' || !drag.current) return;
      event.preventDefault();
      stop();
    }
    window.addEventListener('keydown', keyDown);
    window.addEventListener('blur', stop);
    window.addEventListener('resize', stop);
    return () => {
      window.removeEventListener('keydown', keyDown);
      window.removeEventListener('blur', stop);
      window.removeEventListener('resize', stop);
      const current = drag.current;
      drag.current = null;
      if (current) release(current, viewer);
    };
  }, [stop, viewer]);

  const position = preview ?? marker?.position;
  const anchor = position && viewer.project(position);
  const camera = marker && viewer.getCamera();
  const axisLength = camera ? Math.max(.1, Math.hypot(...camera.camera.map((value, index) => value - camera.target[index])) * .12) : 1;
  const grips = position && anchor?.visible ? axes.flatMap(({axis}):Grip[] => {
    const end:Position = [...position];
    end[axis] += axisLength;
    const projected = viewer.project(end);
    const dx = projected.x - anchor.x;
    const dy = projected.y - anchor.y;
    const length = Math.hypot(dx, dy);
    if (!projected.visible || !Number.isFinite(length) || length < 1) return [];
    return [{axis, x:projected.x, y:projected.y, length, ux:dx / length, uy:dy / length, enabled:length >= 16}];
  }) : [];

  function start(event:ReactPointerEvent<SVGGElement>, grip:Grip) {
    if (!marker || !surface.current || !grip.enabled || drag.current || !event.isPrimary || event.button !== 0) return;
    event.preventDefault();
    const point = {x:event.clientX, y:event.clientY};
    surface.current.setPointerCapture(event.pointerId);
    viewer.stopMotion();
    viewer.setPaused(true);
    drag.current = {
      pointerId:event.pointerId, axis:grip.axis, origin:[...marker.position], start:point, next:point,
      ux:grip.ux, uy:grip.uy, unitsPerPixel:axisLength / grip.length, frame:null, surface:surface.current,
    };
    setActiveAxis(grip.axis);
  }

  function move(event:ReactPointerEvent<SVGSVGElement>) {
    const current = drag.current;
    if (!current || event.pointerId !== current.pointerId) return;
    current.next = {x:event.clientX, y:event.clientY};
    if (current.frame !== null) return;
    current.frame = requestAnimationFrame(() => {
      current.frame = null;
      const next = positionAt(current, current.next);
      if (Number.isFinite(next[current.axis])) setPreview(next);
    });
  }

  function cancelPointer(event:ReactPointerEvent<SVGSVGElement>) {
    if (event.pointerId === drag.current?.pointerId) stop();
  }

  function finish(event:ReactPointerEvent<SVGSVGElement>) {
    if (event.pointerId !== drag.current?.pointerId) return;
    const current = stop();
    if (!current) return;
    const final = positionAt(current, {x:event.clientX, y:event.clientY});
    if (Number.isFinite(final[current.axis]) && final[current.axis] !== current.origin[current.axis]) onPosition(final);
  }

  return <svg ref={surface} className="ad-overlay" aria-label="热点位置与三轴手柄"
    onPointerMove={move} onPointerCancel={cancelPointer} onLostPointerCapture={cancelPointer} onPointerUp={finish}>
    {markers.map(item => {
      const selected = marker?.placeId === item.placeId;
      const p = selected ? anchor : viewer.project(item.position);
      return p?.visible && <g key={item.placeId}>
        <circle cx={p.x} cy={p.y} r={selected ? 7 : 5} fill={selected ? '#e7a34d' : '#2e79bf'}/>
        <text x={p.x + 13} y={p.y + 4}>{item.placeId}</text>
      </g>;
    })}
    {anchor && grips.map(grip => {
      const {name, color} = axes[grip.axis];
      const angle = Math.atan2(grip.uy, grip.ux) * 180 / Math.PI;
      const head = Math.min(12, grip.length * .42);
      return <g key={name} className="ad-axis" data-axis={name} data-active={activeAxis === grip.axis}
        data-muted={!grip.enabled || (activeAxis !== null && activeAxis !== grip.axis)}
        style={{color}} onPointerDown={event => start(event, grip)}>
        <g transform={`translate(${anchor.x} ${anchor.y}) rotate(${angle})`}>
          <line className="ad-axis-outline" x1="5" x2={Math.max(5, grip.length - head / 2)}/>
          <line className="ad-axis-shaft" x1="5" x2={Math.max(5, grip.length - head / 2)}/>
          <path className="ad-axis-head" d={`M ${grip.length} 0 l ${-head} -5 v 10 Z`}/>
          {grip.enabled && <line className="ad-axis-hit" x1={Math.max(14, grip.length * .45)} x2={grip.length + 7}/>}
        </g>
        {grip.enabled && <text className="ad-axis-label" x={grip.x + grip.ux * 11} y={grip.y + grip.uy * 11}
          textAnchor="middle" dominantBaseline="central">{name}</text>}
      </g>;
    })}
  </svg>;
}
