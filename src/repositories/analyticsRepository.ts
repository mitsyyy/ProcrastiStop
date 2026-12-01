import { getLocalDateKey } from '@/features/tasks/antiProcrastinationScheduler';
import type {
  AnalyticsRepository,
  AnalyticsSummary,
  CategoryFocusPoint,
  DailyFocusPoint,
} from '@/types/analytics';
import type { FocusSession } from '@/types/focus';
import type { Task } from '@/types/task';
import { focusRepository } from './focusRepository';
import { taskRepository } from './taskRepository';

const MONDAY_FIRST_LABELS = ['M', 'T', 'W', 'T', 'F', 'S', 'S'] as const;
const MONDAY_FIRST_FULL_NAMES = [
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
  'Sunday',
] as const;

function getSessionLocalDateKey(iso: string | null): string | null {
  if (!iso) return null;
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return null;
  return getLocalDateKey(parsed);
}

function parseDateKeyToMidnightMs(dateKey: string): number {
  const [y, m, d] = dateKey.split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1).getTime();
}

function computeStreaks(completedDateKeys: Set<string>, now: Date): {
  currentStreakDays: number;
  longestStreakDays: number;
} {
  if (completedDateKeys.size === 0) {
    return { currentStreakDays: 0, longestStreakDays: 0 };
  }

  // Current streak: consecutive days ending today or yesterday
  const todayKey = getLocalDateKey(now);
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  const yesterdayKey = getLocalDateKey(yesterday);

  let currentStreakDays = 0;
  let cursor = completedDateKeys.has(todayKey)
    ? new Date(now.getFullYear(), now.getMonth(), now.getDate())
    : completedDateKeys.has(yesterdayKey)
      ? yesterday
      : null;

  while (cursor && completedDateKeys.has(getLocalDateKey(cursor))) {
    currentStreakDays += 1;
    cursor = new Date(cursor.getFullYear(), cursor.getMonth(), cursor.getDate() - 1);
  }

  // Longest streak across all recorded completed dates
  const sortedKeys = Array.from(completedDateKeys).sort();
  let longestStreakDays = 0;
  let running = 0;
  let prevMs: number | null = null;
  const ONE_DAY_MS = 24 * 60 * 60 * 1000;

  for (const key of sortedKeys) {
    const ms = parseDateKeyToMidnightMs(key);
    if (prevMs !== null && Math.round((ms - prevMs) / ONE_DAY_MS) === 1) {
      running += 1;
    } else {
      running = 1;
    }
    if (running > longestStreakDays) {
      longestStreakDays = running;
    }
    prevMs = ms;
  }

  return { currentStreakDays, longestStreakDays };
}

export function computeAnalyticsSummary(
  sessions: FocusSession[],
  tasks: Task[],
  now: Date = new Date(),
): AnalyticsSummary {
  const completedSessions = sessions.filter((s) => s.status === 'completed');
  const finishedOrPartial = sessions.filter(
    (s) =>
      s.status === 'completed' ||
      s.status === 'cancelled' ||
      s.status === 'skipped' ||
      s.status === 'paused_timeout',
  );

  const totalFocusedSeconds = finishedOrPartial.reduce(
    (sum, item) => sum + (item.actualFocusSeconds || 0),
    0,
  );
  const totalFocusedMinutes = Math.round(totalFocusedSeconds / 60);

  // Current week (Monday=0 .. Sunday=6) from device local date
  const todayIndex = (now.getDay() + 6) % 7;
  const todayKey = getLocalDateKey(now);
  const mondayDate = new Date(now.getFullYear(), now.getMonth(), now.getDate() - todayIndex);

  const weekPoints: DailyFocusPoint[] = MONDAY_FIRST_LABELS.map((dayLabel, idx) => {
    const d = new Date(mondayDate);
    d.setDate(mondayDate.getDate() + idx);
    return {
      dayLabel,
      dateKey: getLocalDateKey(d),
      minutes: 0,
      dayIndex: idx,
      isToday: idx === todayIndex,
    };
  });

  const weekSecondsByDateKey = new Map<string, number>();
  for (const point of weekPoints) {
    weekSecondsByDateKey.set(point.dateKey, 0);
  }

  const prevWeekKeys = new Set<string>();
  for (let i = 0; i < 7; i++) {
    const prevDay = new Date(mondayDate);
    prevDay.setDate(mondayDate.getDate() - 7 + i);
    prevWeekKeys.add(getLocalDateKey(prevDay));
  }

  let todaySeconds = 0;
  let prevWeekSeconds = 0;
  const completedDateKeys = new Set<string>();

  for (const session of completedSessions) {
    const localKey = getSessionLocalDateKey(session.endedAt ?? session.startedAt);
    if (localKey) {
      completedDateKeys.add(localKey);
    }
  }

  for (const session of finishedOrPartial) {
    const secs = session.actualFocusSeconds || 0;
    if (secs <= 0) continue;
    const localKey = getSessionLocalDateKey(session.startedAt ?? session.endedAt);
    if (!localKey) continue;

    if (localKey === todayKey) {
      todaySeconds += secs;
    }
    if (weekSecondsByDateKey.has(localKey)) {
      weekSecondsByDateKey.set(localKey, (weekSecondsByDateKey.get(localKey) ?? 0) + secs);
    } else if (prevWeekKeys.has(localKey)) {
      prevWeekSeconds += secs;
    }
  }

  const dailyBreakdown: DailyFocusPoint[] = weekPoints.map((point) => ({
    ...point,
    minutes: Math.round((weekSecondsByDateKey.get(point.dateKey) ?? 0) / 60),
  }));

  const todayFocusedMinutes = Math.round(todaySeconds / 60);
  const weekFocusedMinutes = dailyBreakdown.reduce((sum, pt) => sum + pt.minutes, 0);
  const prevWeekMinutes = Math.round(prevWeekSeconds / 60);
  const weeklyTrendPercent =
    prevWeekMinutes > 0
      ? Math.round(((weekFocusedMinutes - prevWeekMinutes) / prevWeekMinutes) * 100)
      : weekFocusedMinutes > 0
        ? 100
        : 0;

  const averageSessionMinutes =
    completedSessions.length > 0
      ? Math.round(
        completedSessions.reduce((acc, s) => acc + s.actualFocusSeconds / 60, 0) /
        completedSessions.length,
      )
      : 0;

  // Build category breakdown strictly from live Firestore tasks + sessions
  const taskCategoryById = new Map(tasks.map((t) => [t.id, t.category]));
  const categoryStats = new Map<string, CategoryFocusPoint>();
  for (const task of tasks) {
    const existing = categoryStats.get(task.category) ?? {
      category: task.category,
      minutes: 0,
      taskCount: 0,
    };
    existing.taskCount += 1;
    categoryStats.set(task.category, existing);
  }
  for (const session of finishedOrPartial) {
    const category = (session.taskId && taskCategoryById.get(session.taskId)) || 'General';
    const existing = categoryStats.get(category) ?? {
      category,
      minutes: 0,
      taskCount: 0,
    };
    existing.minutes += Math.round((session.actualFocusSeconds || 0) / 60);
    categoryStats.set(category, existing);
  }

  const categoryBreakdown = Array.from(categoryStats.values()).sort(
    (a, b) => b.minutes - a.minutes || b.taskCount - a.taskCount,
  );

  const tasksCompletedCount = tasks.filter((t) => t.status === 'completed').length;
  const tasksTotalCount = tasks.length;
  const taskCompletionRate =
    tasksTotalCount > 0 ? Math.round((tasksCompletedCount / tasksTotalCount) * 100) : 0;

  const { currentStreakDays, longestStreakDays } = computeStreaks(completedDateKeys, now);

  let strongestDayInsight = 'No data yet — complete a focus session to track your weekly rhythm.';
  let bestPoint: DailyFocusPoint | null = null;
  for (const point of dailyBreakdown) {
    if (point.minutes > 0 && (!bestPoint || point.minutes > bestPoint.minutes)) {
      bestPoint = point;
    }
  }
  if (bestPoint && bestPoint.dayIndex !== undefined) {
    const dayName = MONDAY_FIRST_FULL_NAMES[bestPoint.dayIndex] ?? bestPoint.dayLabel;
    strongestDayInsight = `Strongest focus day this week: ${dayName} (${bestPoint.minutes} min).`;
  }

  return {
    totalFocusedMinutes,
    todayFocusedMinutes,
    weekFocusedMinutes,
    todayIndex,
    completedSessionsCount: completedSessions.length,
    averageSessionMinutes,
    currentStreakDays,
    longestStreakDays,
    weeklyTrendPercent,
    tasksCompletedCount,
    tasksTotalCount,
    taskCompletionRate,
    dailyBreakdown,
    categoryBreakdown,
    strongestDayInsight,
  };
}

class FirebaseAnalyticsRepository implements AnalyticsRepository {
  async getSummary(): Promise<AnalyticsSummary> {
    const [sessions, tasks] = await Promise.all([
      focusRepository.getSessions(),
      taskRepository.getAll(),
    ]);
    return computeAnalyticsSummary(sessions, tasks);
  }
}

export const analyticsRepository: AnalyticsRepository = new FirebaseAnalyticsRepository();
