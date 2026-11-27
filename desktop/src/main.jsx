import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import './styles.css';
import { applyPalette, getPalette } from './utils/theme';

applyPalette(getPalette()); // restore the chosen colour theme before the first paint

createRoot(document.getElementById('root')).render(<App />);
