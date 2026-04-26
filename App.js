import 'react-native-gesture-handler';
import React, { useState, useEffect } from 'react';
import { View, Text, ScrollView, StyleSheet } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';

// ── Diagnostic: test Supabase init in a try/catch ──────────────────────────
let _diagStatus = '⏳ Testing...';
let _diagError = null;

function runDiag() {
  try {
    const AsyncStorage = require('@react-native-async-storage/async-storage').default;
    const { createClient } = require('@supabase/supabase-js');
    const client = createClient(
      'https://pzbgpvihuqdhsoseiqko.supabase.co',
      'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InB6YmdwdmlodXFkaHNvc2VpcWtvIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzY2MjYxODYsImV4cCI6MjA5MjIwMjE4Nn0.VuAQDj-dLnvTLGRtB-3gjLX2ZvTQVOaXGJe03rrHX7M',
      { auth: { storage: AsyncStorage, autoRefreshToken: true, persistSession: true, detectSessionInUrl: false } }
    );
    _diagStatus = '✅ Supabase init OK\nauth: ' + typeof client.auth + '\nrealtime: ' + typeof client.realtime;
  } catch (e) {
    _diagStatus = '❌ Supabase init FAILED';
    _diagError = String(e?.message || e) + '\n\n' + String(e?.stack || '').substring(0, 600);
  }
}

runDiag();

export default function App() {
  const [log, setLog] = useState(_diagStatus);
  const [err, setErr] = useState(_diagError);

  useEffect(() => {
    // Also try an async auth call
    (async () => {
      try {
        const AsyncStorage = require('@react-native-async-storage/async-storage').default;
        const { createClient } = require('@supabase/supabase-js');
        const client = createClient(
          'https://pzbgpvihuqdhsoseiqko.supabase.co',
          'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InB6YmdwdmlodXFkaHNvc2VpcWtvIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzY2MjYxODYsImV4cCI6MjA5MjIwMjE4Nn0.VuAQDj-dLnvTLGRtB-3gjLX2ZvTQVOaXGJe03rrHX7M',
          { auth: { storage: AsyncStorage, autoRefreshToken: true, persistSession: true, detectSessionInUrl: false } }
        );
        const { data, error } = await client.auth.getSession();
        if (error) {
          setLog((l) => l + '\ngetSession error: ' + error.message);
        } else {
          setLog((l) => l + '\ngetSession OK, session: ' + (data.session ? 'exists' : 'null'));
        }
      } catch (e) {
        setErr((prev) => (prev || '') + '\nasync error: ' + String(e?.message || e));
      }
    })();
  }, []);

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <ScrollView style={s.container} contentContainerStyle={s.content}>
        <Text style={s.title}>FamilyChat Diagnostic</Text>
        <Text style={[s.status, { color: err ? '#ff5555' : '#55ff55' }]}>{log}</Text>
        {err && <Text style={s.error}>{err}</Text>}
      </ScrollView>
    </GestureHandlerRootView>
  );
}

const s = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#1a1a1a' },
  content: { padding: 24, paddingTop: 60 },
  title: { color: '#fff', fontSize: 20, fontWeight: 'bold', marginBottom: 20 },
  status: { fontSize: 14, marginBottom: 12, lineHeight: 22 },
  error: { color: '#ffcc00', fontSize: 12, fontFamily: 'monospace', lineHeight: 18 },
});
