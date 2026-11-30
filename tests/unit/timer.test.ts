import { afterEach, expect, it, vi } from 'vitest';
import { ReadingClock, formatDuration, nextAlarmTime } from '../../src/core/timer';
afterEach(() => { vi.useRealTimers(); });
it('计时可以开始、暂停、继续和重置，checkpoint 不重复累计', () => {
  vi.useFakeTimers(); const state = { elapsedMs: 0, alarmAt: null }, clock = new ReadingClock(state, vi.fn());
  clock.command({ action: 'start' }); vi.advanceTimersByTime(1200); clock.checkpoint(); vi.advanceTimersByTime(800);
  expect(clock.snapshot().elapsedMs).toBe(2000);
  clock.command({ action: 'pause' }); vi.advanceTimersByTime(3000); expect(clock.snapshot().elapsedMs).toBe(2000);
  clock.command({ action: 'start' }); vi.advanceTimersByTime(1000); expect(clock.snapshot().elapsedMs).toBe(3000);
  clock.command({ action: 'reset' }); expect(clock.snapshot().running).toBe(true); expect(clock.snapshot().elapsedMs).toBe(0);
  clock.close(); expect(clock.snapshot().running).toBe(false);
});
it('闹钟准确触发一次，支持替换、取消和休眠后检查', () => {
  vi.useFakeTimers(); const fired = vi.fn(), state = { elapsedMs: 0, alarmAt: null as number | null }, clock = new ReadingClock(state, fired);
  clock.command({ action: 'setAlarm', at: Date.now() + 1000 }); vi.advanceTimersByTime(1000);
  expect(fired).toHaveBeenCalledTimes(1); expect(state.alarmAt).toBeNull(); clock.checkAlarm(); expect(fired).toHaveBeenCalledTimes(1);
  clock.command({ action: 'setAlarm', at: Date.now() + 1000 }); clock.command({ action: 'setAlarm', at: Date.now() + 3000 }); vi.advanceTimersByTime(2000); expect(fired).toHaveBeenCalledTimes(1);
  clock.command({ action: 'cancelAlarm' }); vi.advanceTimersByTime(5000); expect(fired).toHaveBeenCalledTimes(1);
  state.alarmAt = Date.now() - 1; clock.checkAlarm(); expect(fired).toHaveBeenCalledTimes(2);
});
it('校验闹钟输入与操作，指定时间自动取下一次；格式化不在一小时后回零', () => {
  const clock = new ReadingClock({ elapsedMs: 0, alarmAt: null }, vi.fn());
  for (const input of [null, { action: 'other' }, { action: 'setAlarm', at: NaN }, { action: 'setAlarm', at: Date.now() - 1 }, { action: 'setAlarm', at: Date.now() + 30 * 3600_000 }]) expect(() => clock.command(input)).toThrow();
  const now = new Date(2026, 10, 30, 21, 30).getTime();
  expect(new Date(nextAlarmTime('21:00', now)).getDate()).toBe(1); expect(new Date(nextAlarmTime('22:00', now)).getDate()).toBe(30);
  expect(() => nextAlarmTime('25:99')).toThrow(); expect(formatDuration(25 * 3600_000 + 61_000)).toBe('25:01:01');
});
