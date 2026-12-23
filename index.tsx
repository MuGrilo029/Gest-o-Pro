import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
// Fontes locais (antes vinham do Google Fonts). Só os alfabetos que o português usa e os pesos em uso.
import '@fontsource/plus-jakarta-sans/latin-400.css';
import '@fontsource/plus-jakarta-sans/latin-ext-400.css';
import '@fontsource/plus-jakarta-sans/latin-500.css';
import '@fontsource/plus-jakarta-sans/latin-ext-500.css';
import '@fontsource/plus-jakarta-sans/latin-600.css';
import '@fontsource/plus-jakarta-sans/latin-ext-600.css';
import '@fontsource/plus-jakarta-sans/latin-700.css';
import '@fontsource/plus-jakarta-sans/latin-ext-700.css';
import '@fontsource/plus-jakarta-sans/latin-800.css';
import '@fontsource/plus-jakarta-sans/latin-ext-800.css';
import '@fontsource/plus-jakarta-sans/latin-400-italic.css';
import '@fontsource/plus-jakarta-sans/latin-ext-400-italic.css';
import '@fontsource/plus-jakarta-sans/latin-600-italic.css';
import '@fontsource/plus-jakarta-sans/latin-ext-600-italic.css';
import './index.css';

// Global error handling for easier debugging
window.onerror = function (message, source, lineno, colno, error) {
  alert(`Erro detectado: ${message}\nLink: ${source}:${lineno}`);
  return false;
};

window.onunhandledrejection = function (event) {
  alert(`Promessa rejeitada: ${event.reason}`);
};

const rootElement = document.getElementById('root');
if (!rootElement) {
  throw new Error("Could not find root element to mount to");
}

const root = ReactDOM.createRoot(rootElement);
root.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
