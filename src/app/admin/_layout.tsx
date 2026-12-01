import { Redirect, Stack } from 'expo-router';
import { useEffect } from 'react';

import { useAdminStore } from '@/store/adminStore';
import { useSettingsStore } from '@/store/settingsStore';

export default function AdminPortalLayout() {
  const user = useSettingsStore((s) => s.user);
  const startAdminStreams = useAdminStore((s) => s.startAdminStreams);
  const stopAdminStreams = useAdminStore((s) => s.stopAdminStreams);

  const isAdmin = Boolean(user && user.role === 'admin');

  useEffect(() => {
    if (!isAdmin) {
      stopAdminStreams();
      return;
    }
    startAdminStreams();
    return () => {
      stopAdminStreams();
    };
  }, [isAdmin, startAdminStreams, stopAdminStreams]);

  // Strict isolation guardrail: regular users can never render Admin Portal screens
  if (!isAdmin) {
    return <Redirect href="/(auth)/login" />;
  }

  return (
    <Stack screenOptions={{ headerShown: false, animation: 'slide_from_right' }}>
      <Stack.Screen name="(tabs)" options={{ animation: 'fade' }} />
      <Stack.Screen name="users/create" />
      <Stack.Screen name="users/[uid]" />
    </Stack>
  );
}
