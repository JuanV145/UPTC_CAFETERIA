import { useLayoutEffect } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { SessionProvider } from './auth/session';
import { LoginPage } from './components/LoginPage';
import { LOGIN_PATH, usePath } from './router';
import './styles/global.css';
import './styles/auth.css';

function Root() {
  const path = usePath();
  useLayoutEffect(() => { if (!location.hash) scrollTo(0, 0); }, [path]);
  return path === LOGIN_PATH ? <LoginPage /> : <App />;
}

// Sin StrictMode a propósito: en desarrollo monta los efectos dos veces y eso crearía
// dos veces las escenas WebGL del hero y del menú (cada una con su propio contexto de GPU).
createRoot(document.getElementById('root')!).render(<SessionProvider><Root /></SessionProvider>);
