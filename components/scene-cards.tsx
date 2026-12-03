'use client';
import {useLayoutEffect,useMemo,useRef,useState} from 'react';
import {ArrowLeft,ArrowRight} from 'lucide-react';
import type {ResolvedScene} from '@/lib/campus-config';
import CircularCarousel from './react-bits/CircularCarousel';
import TiltedCard from './react-bits/TiltedCard';
import {Reveal} from './campus-motion';
import {SceneLink} from './scene-navigation';
import styles from '@/app/page.module.css';
const shortTitle=(scene:ResolvedScene)=>scene.definition.title.replace('武汉理工大学（余家头校区）','');
const status=(scene:ResolvedScene)=>scene.version?(scene.version.status==='production'?'模型可浏览':'测试模型可浏览'):scene.definition.availability==='pending'?'模型准备中':'三维暂不可用';
const actionLabel=(scene:ResolvedScene)=>scene.version?'进入三维展示':'查看板块介绍';
const destination=(scene:ResolvedScene)=>`/scenes/${scene.definition.id}`;
const categoryLabel = (scene: ResolvedScene) =>
 `${scene.definition.kind === 'indoor' ? '室内体验' : '室外风光'} · ${status(scene)}`;

function CopyLine({as: Tag, values, current, className, summary = false}: {
 as: 'p' | 'h3'; values: string[]; current: string; className?: string; summary?: boolean;
}) {
 const track = useRef<HTMLDivElement>(null);
 const previous = useRef(current);

 useLayoutEffect(() => {
  const last = previous.current;
  previous.current = current;
  if (last === current || !track.current) return;

  const nodes = Array.from(track.current.children) as HTMLElement[];
  const incoming = nodes.find(node => node.textContent === current);
  // Capture the visible text before cancelling an interrupted handoff.
  const layers = nodes.map(node => {
   const animations = node.getAnimations();
   const computed = animations.length ? getComputedStyle(node) : null;
   return {
    node,
    animations,
    opacity: computed ? Number(computed.opacity) : Number(node.textContent === last),
    transform: computed?.transform ?? 'none'
   };
  });
  const outgoing = layers.find(layer => layer.opacity > 0);
  layers.forEach(layer => layer.animations.forEach(animation => animation.cancel()));
  if (!incoming || typeof incoming.animate !== 'function' ||
   window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

  const compact = window.matchMedia('(max-width: 700px)').matches;
  const enterDuration = compact ? (summary ? 135 : 130) : (summary ? 165 : 160);
  const easing = 'cubic-bezier(.2,.7,.25,1)';
  if (outgoing?.node === incoming) {
   incoming.animate([
    {opacity: outgoing.opacity, transform: outgoing.transform},
    {opacity: 1, transform: 'translateY(0)'}
   ], {duration: enterDuration, easing});
   return;
  }
  const exit = outgoing ? (compact ? 70 : 90) : 0;
  outgoing?.node.animate([
   {opacity: outgoing.opacity, transform: outgoing.transform},
   {opacity: 0, transform: `translateY(-${compact ? 2 : 4}px)`}
  ], {duration: exit, easing: 'ease-in'});

  const lift = (summary ? 6 : 8) * (compact ? 0.5 : 1);
  incoming.animate([
   {opacity: 0, transform: `translateY(${lift}px)`},
   {opacity: 1, transform: 'translateY(0)'}
  ], {
   delay: exit + (summary ? (compact ? 25 : 35) : 0),
   duration: enterDuration,
   easing, fill: 'backwards'
  });
 }, [current, summary]);

 return <div ref={track} className={styles.copyTrack}>
  {Array.from(new Set(values)).map(value =>
   <Tag key={value} className={className} aria-hidden={value !== current}>{value}</Tag>
  )}
 </div>;
}

export function SceneCards({scenes,showcase=false}:{scenes:ResolvedScene[];showcase?:boolean}) {
 const [active,setActive]=useState(0);
 const [selection,setSelection]=useState<{index:number;nonce:number}>();
 const items=useMemo(()=>scenes.map(scene=>({src:scene.definition.poster,alt:scene.definition.posterAlt,title:shortTitle(scene),subtitle:scene.definition.kind==='indoor'?'室内体验':'室外风光'})),[scenes]);
 if(!showcase) return <div className={styles.sceneGrid}>{scenes.map((scene,index)=>{
 const d=scene.definition;
 return <Reveal key={d.id} delay={index*.14}><SceneLink href={destination(scene)} className={styles.sceneCard}>
  <div data-image-reveal className={styles.sceneCover}><TiltedCard imageSrc={d.poster} altText={d.posterAlt} containerHeight="220px" imageHeight="220px" imageWidth="100%" rotateAmplitude={5} scaleOnHover={1.025} showMobileWarning={false} showTooltip={false}/><span>{d.kind==='indoor'?'室内':'室外'}</span>{d.poster==='/campus-scan-placeholder.jpg'&&<small>占位封面 · 正式照片待提供</small>}</div>
  <div className={styles.sceneCardBody}><p className={styles.kicker}>{status(scene)}</p><h3>{shortTitle(scene)}</h3><p>{d.summary}</p><span>{actionLabel(scene)} <ArrowRight data-scene-arrow aria-hidden="true" size={17}/></span></div>
 </SceneLink></Reveal>})}</div>;
 if(!scenes.length)return null;
 const scene=scenes[active] ?? scenes[0], d=scene.definition;
 const select=(index:number)=>setSelection(previous=>({index:(index+scenes.length)%scenes.length,nonce:(previous?.nonce ?? 0)+1}));
 return <div className={styles.sceneShowcase} role="region" aria-label="展示场景切换">
  <div className={styles.sceneReel}>
   <CircularCarousel items={items} preset="cylinder" intro="rise" cardWidth={460} aspectRatio={1.45} gap={48} curve={0.8} tilt={-8} perspective={2200} autoplay="off" speed={8} momentum={0.35} parallax={0.12} stretch={0.12} depthFade={0.38} fadeColor="#edf6ff" innerShade={0.75} cornerRadius={18} captions selection={selection} onChange={setActive} ariaLabel="选择校园模型，可拖动或使用左右方向键切换" />

  </div>
  <p className={styles.reelHint}>拖动卡片探索 · 点击封面聚焦</p>
  <div className={styles.reelControls}><button aria-label="上一个场景" onClick={()=>select(active-1)}><ArrowLeft size={18}/></button><div className={styles.reelTabs}>{scenes.map((item,index)=><button key={item.definition.id} aria-pressed={index===active} className={index===active?styles.reelTabActive:''} onClick={()=>select(index)}>{shortTitle(item)}</button>)}</div><button aria-label="下一个场景" onClick={()=>select(active+1)}><ArrowRight size={18}/></button></div>
  <div className={styles.reelCopy}>
   <div aria-live="polite" aria-atomic="true">
    <CopyLine as="p" className={styles.kicker} values={scenes.map(categoryLabel)} current={categoryLabel(scene)} />
    <CopyLine as="h3" values={scenes.map(shortTitle)} current={shortTitle(scene)} />
    <CopyLine as="p" className={styles.reelSummary} values={scenes.map(item => item.definition.summary)} current={d.summary} summary />
   </div>
   <SceneLink href={destination(scene)} className={`${styles.primaryButton} ${styles.linkButton}`}>{actionLabel(scene)} <ArrowRight data-scene-arrow aria-hidden="true" size={17}/></SceneLink>{d.poster==='/campus-scan-placeholder.jpg'&&<small>占位封面 · 正式照片待提供</small>}</div>
 </div>;
}
