import { useEffect, useRef, useState } from 'react';
import type { TimerCommand, TimerSnapshot } from '../../shared/types';
import { formatDuration, nextAlarmTime } from '../../core/timer';

export function Timer({ initial, onError }: { initial: TimerSnapshot; onError(message: string): void }) {
  const [snapshot, setSnapshot] = useState(initial), [now, setNow] = useState(Date.now());
  const [open, setOpen] = useState(false), [ringing, setRinging] = useState(false), [busy, setBusy] = useState(false);
  const [mode, setMode] = useState<'countdown' | 'time'>('countdown'), [minutes, setMinutes] = useState('25'), [time, setTime] = useState('21:00');
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => { setSnapshot(initial); }, [initial]);
  useEffect(() => {
    const tick = setInterval(() => setNow(Date.now()), 250);
    const off = window.reader.onAlarm(() => {
      setRinging(true);
      setSnapshot((value) => ({ ...value, elapsedMs: value.elapsedMs + (value.running ? Math.max(0, Date.now() - value.sampledAt) : 0), sampledAt: Date.now(), alarmAt: null }));
      try {
        const audio = new AudioContext();
        for (let i = 0; i < 3; i++) {
          const oscillator = audio.createOscillator(), volume = audio.createGain();
          oscillator.frequency.value = i === 1 ? 784 : 659;
          volume.gain.setValueAtTime(0.045, audio.currentTime + i * 0.22);
          volume.gain.exponentialRampToValueAtTime(0.001, audio.currentTime + i * 0.22 + 0.2);
          oscillator.connect(volume); volume.connect(audio.destination); oscillator.start(audio.currentTime + i * 0.22); oscillator.stop(audio.currentTime + i * 0.22 + 0.2);
        }
        setTimeout(() => { void audio.close(); }, 1000);
      } catch { /* A visible reminder is always available. */ }
    });
    const outside = (event: PointerEvent) => { if (!root.current?.contains(event.target as Node)) setOpen(false); };
    const key = (event: KeyboardEvent) => { if (event.key === 'Escape') setOpen(false); };
    window.addEventListener('pointerdown', outside); window.addEventListener('keydown', key);
    return () => { clearInterval(tick); off(); window.removeEventListener('pointerdown', outside); window.removeEventListener('keydown', key); };
  }, []);
  const command = async (input: TimerCommand) => {
    if (busy) return;
    setBusy(true);
    try { const result = await window.reader.timer(input); setSnapshot(result.timer); setNow(Date.now()); if (result.error) onError(result.error); }
    catch { onError('计时设置未能保存，请重试。'); }
    finally { setBusy(false); }
  };
  const setAlarm = async () => {
    try {
      const count = Number(minutes);
      if (mode === 'countdown' && (!Number.isInteger(count) || count < 1 || count > 1440)) throw new Error('倒计时请填写 1–1440 分钟。');
      await command({ action: 'setAlarm', at: mode === 'time' ? nextAlarmTime(time) : Date.now() + count * 60_000 });
    } catch (error) { onError((error as Error).message); }
  };
  const elapsed = snapshot.elapsedMs + (snapshot.running ? Math.max(0, now - snapshot.sampledAt) : 0);
  return <div className="timer-widget" ref={root}>
    <button className={`timer-trigger ${snapshot.running ? 'is-running' : ''}`} aria-label="阅读计时与闹钟" aria-expanded={open} onClick={() => setOpen(!open)}>
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true"><circle cx="12" cy="13" r="8" stroke="currentColor" strokeWidth="1.6" /><path d="M12 9v4l3 2M9 2h6M12 2v3" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" /></svg>
      <span>{formatDuration(elapsed)}</span>{snapshot.alarmAt !== null && <i className="alarm-dot" title="已设置提醒" />}
    </button>
    {open && <section className="timer-panel" role="dialog" aria-label="阅读计时设置">
      <div className="panel-heading"><span>留一段时间给阅读</span><button className="icon-button" aria-label="关闭计时设置" onClick={() => setOpen(false)}>×</button></div>
      <output className="timer-digits" aria-label="阅读计时" aria-live="off">{formatDuration(elapsed)}</output>
      <div className="timer-controls"><button className="solid-small" disabled={busy} onClick={() => void command({ action: snapshot.running ? 'pause' : 'start' })}>{snapshot.running ? '暂停计时' : '开始计时'}</button><button className="plain-small" disabled={busy} onClick={() => void command({ action: 'reset' })}>重置计时</button></div>
      <div className="timer-section-title">阅读提醒</div>
      <div className="segmented"><button aria-pressed={mode === 'countdown'} onClick={() => setMode('countdown')}>倒计时</button><button aria-pressed={mode === 'time'} onClick={() => setMode('time')}>指定时间</button></div>
      <div className="alarm-fields">{mode === 'countdown' ? <label>在 <input type="number" aria-label="提醒分钟数" min="1" max="1440" value={minutes} onChange={(event) => setMinutes(event.target.value)} /> 分钟后提醒</label> : <label>提醒时间 <input type="time" aria-label="闹钟时间" value={time} onChange={(event) => setTime(event.target.value)} /></label>}<button className="plain-small" disabled={busy} onClick={() => void setAlarm()}>设置提醒</button></div>
      {snapshot.alarmAt !== null && <div className="active-alarm"><span>剩余 {formatDuration(Math.max(0, snapshot.alarmAt - now))}<small>{new Date(snapshot.alarmAt).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })} 提醒</small></span><button disabled={busy} onClick={() => void command({ action: 'cancelAlarm' })}>取消提醒</button></div>}
      <p className="timer-hint">保持应用打开即可收到提醒，最小化后也有效。关闭应用时会暂停阅读计时。</p>
    </section>}
    {ringing && <div className="alarm-backdrop"><section className="alarm-dialog" role="alertdialog" aria-labelledby="alarm-title" aria-describedby="alarm-description"><span className="alarm-symbol" aria-hidden="true">◷</span><h2 id="alarm-title">阅读提醒时间到了</h2><p id="alarm-description">合上书，休息一下眼睛吧。<br />好故事可以慢慢读。</p><div><button className="plain-small" onClick={() => { setRinging(false); void command({ action: 'setAlarm', at: Date.now() + 5 * 60_000 }); }}>5 分钟后再提醒</button><button className="solid-small" onClick={() => setRinging(false)}>知道了</button></div></section></div>}
  </div>;
}
