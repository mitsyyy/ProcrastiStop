import { Redirect } from 'expo-router';

import { useSettingsStore } from '@/store/settingsStore';

export default function AdminIndexRedirect() {
  const user = useSettingsStore((s) => s.user);
  if (!user || user.role !== 'admin') {
    return <Redirect href="/(auth)/login" />;
  }
  return <Redirect href={'/admin/(tabs)/overview' as never} />;
}
