import type { TimerState, TimerSnapshot, TimerCommand } from '../shared/types';

export function formatDuration(milliseconds: number): string {
  const seconds = Math.floor(Math.max(0, milliseconds) / 1000);
  return [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60].map((part) => String(part).padStart(2, '0')).join(':');
}
export function nextAlarmTime(value: string, now = Date.now()): number {
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(value)) throw new Error('请选择有效的提醒时间。');
  const target = new Date(now), [hours, minutes] = value.split(':').map(Number);
  target.setHours(hours, minutes, 0, 0);
  if (target.getTime() <= now) target.setDate(target.getDate() + 1);
  return target.getTime();
}

// Runtime ownership stays in the main process, including while the window is minimized.
export class ReadingClock {
  private startedAt: number | null = null;
  private timeout?: ReturnType<typeof setTimeout>;
  constructor(private state: TimerState, private onAlarm: () => void) {}
  snapshot(): TimerSnapshot {
    const now = Date.now();
    return { ...this.state, elapsedMs: this.state.elapsedMs + (this.startedAt === null ? 0 : Math.max(0, now - this.startedAt)), running: this.startedAt !== null, sampledAt: now };
  }
  checkpoint() {
    const snapshot = this.snapshot(); this.state.elapsedMs = snapshot.elapsedMs;
    if (this.startedAt !== null) this.startedAt = snapshot.sampledAt;
  }
  command(input: unknown) {
    const value = input as TimerCommand;
    if (!value || typeof value !== 'object') throw new Error('无效的计时操作。');
    switch (value.action) {
      case 'start': if (this.startedAt === null) this.startedAt = Date.now(); break;
      case 'pause': this.checkpoint(); this.startedAt = null; break;
      case 'reset': this.state.elapsedMs = 0; if (this.startedAt !== null) this.startedAt = Date.now(); break;
      case 'cancelAlarm': this.state.alarmAt = null; break;
      case 'setAlarm':
        if (!Number.isSafeInteger(value.at) || value.at <= Date.now() || value.at > Date.now() + 25 * 3600_000) throw new Error('提醒时间需要在未来 24 小时内。');
        this.state.alarmAt = value.at; break;
      default: throw new Error('无效的计时操作。');
    }
    this.checkpoint(); this.checkAlarm();
  }
  checkAlarm() {
    clearTimeout(this.timeout);
    if (this.state.alarmAt === null) return;
    const remaining = this.state.alarmAt - Date.now();
    if (remaining <= 0) { this.state.alarmAt = null; this.onAlarm(); return; }
    this.timeout = setTimeout(() => this.checkAlarm(), Math.min(remaining, 2_147_000_000));
    this.timeout.unref?.();
  }
  close() { this.checkpoint(); this.startedAt = null; clearTimeout(this.timeout); }
}
