import { useState } from 'react';
import type { Preferences } from '../../shared/types';

export function Settings({ preferences: value, onChange }: { preferences: Preferences; onChange(input: Partial<Preferences>): void }) {
  const [open, setOpen] = useState(false);
  return <div className="settings-widget"><button className="plain-small" aria-label="排版与主题" aria-expanded={open} onClick={() => setOpen(!open)}>排版与主题</button>{open && <section className="settings-panel" aria-label="阅读设置">
    <div className="panel-heading">阅读设置<button className="icon-button" aria-label="关闭阅读设置" onClick={() => setOpen(false)}>×</button></div>
    <label>主题<select aria-label="主题" value={value.theme} onChange={(event) => onChange({ theme: event.target.value as Preferences['theme'] })}><option value="light">明亮</option><option value="dark">深色</option><option value="system">跟随系统</option></select></label>
    <label>字体（TXT / EPUB）<select aria-label="正文字体" value={value.fontFamily} onChange={(event) => onChange({ fontFamily: event.target.value as Preferences['fontFamily'] })}><option value="serif">宋体 / 衬线</option><option value="sans">黑体 / 无衬线</option></select></label>
    <label>行距<select aria-label="正文行距" value={value.lineHeight} onChange={(event) => onChange({ lineHeight: Number(event.target.value) })}><option value="1.5">紧凑 1.5</option><option value="1.9">舒适 1.9</option><option value="2.3">宽松 2.3</option></select></label>
    <label>阅读宽度<select aria-label="阅读宽度" value={value.readingWidth} onChange={(event) => onChange({ readingWidth: Number(event.target.value) })}><option value="600">窄 · 600</option><option value="760">中 · 760</option><option value="920">宽 · 920</option></select></label>
    <label className="checkbox-label"><input type="checkbox" checked={value.txtChapters} onChange={(event) => onChange({ txtChapters: event.target.checked })} />识别 TXT 章节目录</label>
    <p>排版设置用于 TXT / EPUB；PDF 保留原始版式。</p>
  </section>}</div>;
}
