'use client';
import type {SceneBindings} from '@/lib/scene-schema';
import {NumberField} from './fields';
type Navigation=NonNullable<SceneBindings['navigation']>;
export function NavigationEditor({value,onChange}:{value:Navigation;onChange:(v:Navigation)=>void}){
 return <section>
 <h3>室内区域校准</h3>
 <p className="ad-muted">在左侧模型上绘制行走区和障碍。点击已有轮廓后，可拖动顶点。</p>
 {(['walkable','obstacles'] as const).map(k=><div key={k}>{value[k].map((p,i)=><div className="ad-inline" key={i}><span>{k==='walkable'?'行走区':'障碍'} {i+1} · {p.length} 顶点</span><button onClick={()=>onChange({...value,[k]:value[k].filter((_,n)=>n!==i)})}>删除</button></div>)}</div>)}
 {(['floorY','eyeHeight','radius','speed'] as const).map((key,i)=><NumberField key={key} label={['地面高度','视点高度','人物半径','行走速度'][i]} value={value[key]} onChange={n=>onChange({...value,[key]:n})}/>)}<label className="ad-check"><input type="checkbox" checked={value.calibrated} onChange={e=>onChange({...value,calibrated:e.target.checked})}/>确认已校准（发布时仍检查视点合法性）</label></section>;
}
