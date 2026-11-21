import React from 'react';
import { createRoot } from 'react-dom/client';
import '@xyflow/react/dist/style.css';
import './styles.css';
import App from './App.jsx';
import ErrorBoundary from './components/ErrorBoundary.jsx';
import { installClientLogging } from './lib/clientlog.js';
installClientLogging();
createRoot(document.getElementById('root')).render(<ErrorBoundary><App /></ErrorBoundary>);
