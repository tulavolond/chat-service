import { useEffect, useState } from 'react';
import { AuthProvider } from '../lib/auth-context';
import '../styles/chat.css';

function getInitialTheme() {
  if (typeof window !== 'undefined') {
    const saved = localStorage.getItem('chat-theme');
    if (saved === 'light' || saved === 'dark') return saved;
  }
  return 'dark';
}

export default function App({ Component, pageProps }) {
  const [theme, setTheme] = useState(getInitialTheme);

  useEffect(() => {
    document.documentElement.setAttribute('data-bs-theme', theme);
    document.documentElement.setAttribute('data-theme', theme);
    localStorage.setItem('chat-theme', theme);
  }, [theme]);

  return (
    <AuthProvider>
      <Component {...pageProps} theme={theme} setTheme={setTheme} />
    </AuthProvider>
  );
}