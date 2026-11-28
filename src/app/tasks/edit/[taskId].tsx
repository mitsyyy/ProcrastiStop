import { router, useLocalSearchParams } from 'expo-router';
import { StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppHeader } from '@/components/ui/AppHeader';
import { ErrorState } from '@/components/ui/ErrorState';
import { ScreenBackground } from '@/components/ui/ScreenBackground';
import { Spacing } from '@/constants/theme';
import { TaskForm, type TaskFormValues } from '@/features/tasks/TaskForm';
import { useSettingsStore } from '@/store/settingsStore';
import { useTaskStore } from '@/store/taskStore';

export default function EditTaskScreen() {
  const insets = useSafeAreaInsets();
  const rawParams = useLocalSearchParams<{ taskId: string | string[] }>();
  const taskId = Array.isArray(rawParams.taskId) ? rawParams.taskId[0] : rawParams.taskId;

  const task = useTaskStore((s) => s.tasks.find((item) => item.id === taskId));
  const updateTask = useTaskStore((s) => s.updateTask);
  const showToast = useSettingsStore((s) => s.showToast);

  if (!task) {
    return (
      <ScreenBackground variant="surface">
        <View style={[styles.missingWrap, { paddingTop: insets.top + Spacing.md }]}>
          <AppHeader title="Edit task" onBack={() => router.back()} />
          <ErrorState
            title="Task not found"
            message="This task may have been deleted."
            onRetry={() => router.replace('/(tabs)/tasks')}
          />
        </View>
      </ScreenBackground>
    );
  }

  const handleSubmit = async (values: TaskFormValues) => {
    const startTimeChanged = values.dailySessionStartTime !== task.dailySessionStartTime;
    await updateTask(task.id, {
      ...values,
      ...(startTimeChanged
        ? {
            lastAutoStartedDate: null,
            lastSkippedAt: null,
            rescheduledStartAt: null,
            ...(task.status === 'skipped' ? { status: 'pending' as const } : {}),
          }
        : {}),
    });
    showToast('Task and anti-procrastination schedule updated.', 'success');
    router.back();
  };

  return (
    <TaskForm
      mode="edit"
      editingTaskId={task.id}
      initialTask={task}
      onSubmit={handleSubmit}
      onCancel={() => router.back()}
    />
  );
}

const styles = StyleSheet.create({
  missingWrap: {
    flex: 1,
    paddingHorizontal: Spacing.xl,
  },
});
