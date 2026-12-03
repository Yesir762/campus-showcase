import type {SiteConfig,ResolvedScene} from '@/lib/campus-config';
import {SiteShell} from './site-shell';
import {SceneCards} from './scene-cards';
import {HomeEntrance} from './home-entrance';
import {CampusTitle,Reveal,SectionTitle} from './campus-motion';
import styles from '@/app/page.module.css';
export function CampusHome({site,scenes}:{site:SiteConfig;scenes:ResolvedScene[]}) {
 return <HomeEntrance><SiteShell site={site}>
  <section id="top" data-hero className={styles.hero}><img src="/campus-scan-placeholder.jpg" alt="AI 生成校园占位视觉，非真实校园照片" data-hero-image className={styles.heroImage}/><div className={styles.heroShade}/><div className={styles.scanGrid}/><div className={styles.heroContent}><p className={styles.eyebrow}><span/>{site.eyebrow}</p><CampusTitle text={site.heroTitle}/><p data-hero-copy className={styles.heroText}>{site.heroDescription}</p><div data-hero-copy className={styles.heroActions}><a className={`${styles.primaryButton} ${styles.linkButton}`} href="#campus-3d">选择探索板块 →</a></div></div><span className={styles.placeholderLabel}>AI 生成占位视觉 · 待替换正式校园照片</span></section>
  <section data-motion-section id="about" className={styles.aboutSection}>
   <SectionTitle english="ABOUT"/>
   <div data-motion-copy className={styles.aboutLead}>
    <p className={styles.kicker}>校园概览</p>
    <h2>{site.aboutTitle}</h2>
   </div>
   <div data-motion-copy className={styles.aboutCopy}>
    <p>{site.aboutDescription}</p>
    <div className={styles.aboutStats}>
     <div><strong>1956</strong><span>余家头新校园始建</span></div>
     <div><strong>2022</strong><span>校区建筑群入选第六批中国20世纪建筑遗产</span></div>
     <div><strong>04</strong><span>航海博物馆设有四个展区</span></div>
    </div>
   </div>
   <figure data-motion-copy className={styles.aboutPhoto}>
    <img src="/yujiatou-campus-gate.jpg" alt="武汉理工大学余家头校区校门，门楣上写着金色校名" width={2592} height={1936} loading="lazy" decoding="async"/>
    <figcaption>
     余家头校区校门，2013 年 · <a href="https://commons.wikimedia.org/wiki/File:武汉理工大学余家头分校.JPG">Towerman 摄</a> · <a href="https://creativecommons.org/licenses/by-sa/3.0/">CC BY-SA 3.0</a>
    </figcaption>
   </figure>
  </section>
  <section data-motion-section id="campus-3d" className={styles.catalogSection}><SectionTitle english="EXPLORE"/><div data-motion-copy className={styles.sectionHeading}><div><p className={styles.kicker}>探索余家头</p><h2>选择一处风景，开始探索</h2></div><p>{scenes.filter(s=>s.version).length} 处模型已接入 · {scenes.filter(s=>!s.version).length} 处资料准备中</p></div><Reveal><SceneCards scenes={scenes} showcase/></Reveal></section>
 </SiteShell></HomeEntrance>;
}
