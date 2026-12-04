import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { useColorScheme } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { buildColors, palettes } from '../theme/colors';

const ThemeContext = createContext(null);

export const ThemeProvider = ({ children }) => {
  const systemScheme = useColorScheme();
  const [theme, setTheme] = useState('system'); // 'light' | 'dark' | 'system'
  const [palette, setPalette] = useState('nocturne'); // see theme/colors.js palettes

  useEffect(() => {
    AsyncStorage.getItem('theme').then((stored) => { if (stored) setTheme(stored); }).catch(() => {});
    AsyncStorage.getItem('palette').then((stored) => { if (stored && palettes[stored]) setPalette(stored); }).catch(() => {});
  }, []);

  const changeTheme = async (newTheme) => {
    setTheme(newTheme);
    try { await AsyncStorage.setItem('theme', newTheme); } catch {}
  };

  const changePalette = async (id) => {
    if (!palettes[id]) return;
    setPalette(id);
    try { await AsyncStorage.setItem('palette', id); } catch {}
  };

  const isDark = !!palettes[palette]?.forceDark || theme === 'dark' || (theme === 'system' && systemScheme === 'dark');
  const c = useMemo(() => buildColors(palette, isDark), [palette, isDark]);

  return (
    <ThemeContext.Provider value={{ theme, isDark, colors: c, changeTheme, palette, changePalette }}>
      {children}
    </ThemeContext.Provider>
  );
};

export const useTheme = () => {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error('useTheme must be used within ThemeProvider');
  return ctx;
};
