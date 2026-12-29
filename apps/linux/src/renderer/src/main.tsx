import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { View } from './views.tsx';
import './styles.css';
import { installWindowKeys } from './shell/keys.ts';

// Only the talk window drives the canvas with its keys (not Themes, Settings or the presenter).
const view = new URLSearchParams(location.search).get('view') ?? 'talk';
if (view === 'talk') installWindowKeys();

const root = document.getElementById('root');
if (root) createRoot(root).render(<StrictMode><View /></StrictMode>);
