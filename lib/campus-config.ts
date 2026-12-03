import { z } from 'zod';
import siteData from '@/config/site.json';
import sceneData from '@/config/scenes.json';
import { sceneSchema, resolveScene } from './scene-schema';
export type { SceneVersion, SceneBindings, ResolvedScene, SceneDefinition } from './scene-schema';
export const siteSchema = z.object({schoolName:z.string(),shortName:z.string(),eyebrow:z.string(),heroTitle:z.string(),heroDescription:z.string(),aboutTitle:z.string(),aboutDescription:z.string(),footerNote:z.string(),hotspotPopupEffects:z.boolean().default(true),theme:z.object({primary:z.string(),accent:z.string()})});
export const siteConfig = siteSchema.parse(siteData);

const previousAboutDefaults = {
  aboutTitle: '校园，在时间与光影里生长',
  aboutDescription: '这里将呈现经学校确认的办学历史、校园特色与文化介绍。当前版本重点验证页面体验与三维模型接入流程，所有文字与视觉素材均可独立维护。',
};

export function resolveSiteConfig(saved: Partial<SiteConfig>): SiteConfig {
  const config = {...siteConfig, ...saved};
  for (const field of ['aboutTitle', 'aboutDescription'] as const) {
    if (config[field] === previousAboutDefaults[field]) {
      config[field] = siteConfig[field];
    }
  }
  return config;
}

export const initialSceneCatalog = sceneData.scenes.map(s=>resolveScene(sceneSchema.parse(s)));
if(new Set(initialSceneCatalog.map(s=>s.definition.id)).size!==initialSceneCatalog.length) throw Error('场景编号重复');

export type SiteConfig = z.infer<typeof siteSchema>;
export type Place = {id:string;name:string;category:string;description:string;image:string;imageAlt:string;order:number;coveredByScene:boolean;viewId:string|null};
