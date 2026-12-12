import { createNavigationContainerRef } from '@react-navigation/native';

// Shared ref for navigating imperatively from outside React components (e.g.
// a native-event handler). Must be attached to <NavigationContainer ref=.../>
// in navigation/index.js — attaching it to an inner Stack.Navigator instead
// (as MainNavigator previously did) never populates .current; only the
// container itself exposes the real navigation object.
export const navigationRef = createNavigationContainerRef();
