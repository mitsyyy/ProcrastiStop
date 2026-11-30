import { getLocalDateKey } from '@/features/tasks/antiProcrastinationScheduler';
import { ensureStorageSeeded, readJsonItem, STORAGE_KEYS } from '@/services/local/storage';
import type {
  AnalyticsBaseline,
  AnalyticsRepository,
  AnalyticsSummary,
  CategoryFocusPoint,
  DailyFocusPoint,
} from '@/types/analytics';
import { focusRepository } from './focusRepository';
import { taskRepository } from './taskRepository';

const MONDAY_FIRST_LABELS = ['M', 'T', 'W', 'T', 'F', 'S', 'S'] as const;

const FALLBACK_BASELINE: AnalyticsBaseline = {
  weeklyTrendPercent: 0,
  currentStreakDays: 0,
  longestStreakDays: 0,
  dailyFocusHistory: [
    { dayLabel: 'M', dateKey: 'mon', minutes: 0 },
    { dayLabel: 'T', dateKey: 'tue', minutes: 0 },
    { dayLabel: 'W', dateKey: 'wed', minutes: 0 },
    { dayLabel: 'T', dateKey: 'thu', minutes: 0 },
    { dayLabel: 'F', dateKey: 'fri', minutes: 0 },
    { dayLabel: 'S', dateKey: 'sat', minutes: 0 },
    { dayLabel: 'S', dateKey: 'sun', minutes: 0 },
  ],
  strongestDayInsight: 'Start a focus session to begin tracking your weekly patterns.',
};

function getSessionLocalDateKey(iso: string | null): string | null {
  if (!iso) return null;
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return null;
  return getLocalDateKey(parsed);
}

class MockAnalyticsRepository implements AnalyticsRepository {
  async getBaseline(): Promise<AnalyticsBaseline> {
    await ensureStorageSeeded();
    const saved = await readJsonItem<AnalyticsBaseline>(STORAGE_KEYS.ANALYTICS_BASELINE);
    return saved ?? FALLBACK_BASELINE;
  }

  async getSummary(): Promise<AnalyticsSummary> {
    const [baseline, sessions, tasks] = await Promise.all([
      this.getBaseline(),
      focusRepository.getSessions(),
      taskRepository.getAll(),
    ]);

    const completedSessions = sessions.filter((s) => s.status === 'completed');
    const finishedOrPartial = sessions.filter(
      (s) => s.status === 'completed' || s.status === 'cancelled' || s.status === 'skipped',
    );

    const totalFocusedSeconds = finishedOrPartial.reduce(
      (sum, item) => sum + (item.actualFocusSeconds || 0),
      0,
    );
    const totalFocusedMinutes = Math.round(totalFocusedSeconds / 60);

    // Fix 3: Compute current week (Monday=0 .. Sunday=6) dynamically from device local date
    const now = new Date();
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

    // Track previous week keys for real week-over-week trend calculation
    const prevWeekKeys = new Set<string>();
    for (let i = 0; i < 7; i++) {
      const prevDay = new Date(mondayDate);
      prevDay.setDate(mondayDate.getDate() - 7 + i);
      prevWeekKeys.add(getLocalDateKey(prevDay));
    }

    let todaySeconds = 0;
    let prevWeekSeconds = 0;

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

    // Build category breakdown from tasks + sessions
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
      existing.minutes += Math.round(session.actualFocusSeconds / 60);
      categoryStats.set(category, existing);
    }

    const categoryBreakdown = Array.from(categoryStats.values()).sort(
      (a, b) => b.minutes - a.minutes || b.taskCount - a.taskCount,
    );

    const tasksCompletedCount = tasks.filter((t) => t.status === 'completed').length;
    const tasksTotalCount = tasks.length;
    const taskCompletionRate =
      tasksTotalCount > 0 ? Math.round((tasksCompletedCount / tasksTotalCount) * 100) : 0;

    return {
      totalFocusedMinutes,
      todayFocusedMinutes,
      weekFocusedMinutes,
      todayIndex,
      completedSessionsCount: completedSessions.length,
      averageSessionMinutes,
      currentStreakDays: completedSessions.length > 0 ? Math.max(1, baseline.currentStreakDays) : 0,
      longestStreakDays: Math.max(baseline.longestStreakDays, completedSessions.length > 0 ? 1 : 0),
      weeklyTrendPercent,
      tasksCompletedCount,
      tasksTotalCount,
      taskCompletionRate,
      dailyBreakdown,
      categoryBreakdown,
      strongestDayInsight: baseline.strongestDayInsight,
    };
  }
}

export const analyticsRepository: AnalyticsRepository = new MockAnalyticsRepository();
