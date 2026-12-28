// import { useEffect, useState } from 'react';
// import { AuthProvider } from '../lib/auth-context';
// import UpdateButton from '../components/UpdateButton';

// // Безопасная функция для получения темы при первом рендере
// function getInitialTheme() {
//   return 'dark';
// }

// export default function App({ Component, pageProps }) {
//   const [theme, setTheme] = useState(getInitialTheme);

//   useEffect(() => {
//     document.documentElement.setAttribute('data-bs-theme', theme);
//     localStorage.setItem('chat-theme', theme);
//   }, [theme]);

//   return (
//     <AuthProvider>
//       <Component {...pageProps} theme={theme} setTheme={setTheme} />
//       <UpdateButton />
//     </AuthProvider>
//   );
// }


import { useEffect, useState } from 'react';
import { AuthProvider } from '../lib/auth-context';

// Безопасная функция для получения темы при первом рендере
function getInitialTheme() {
  // if (typeof window !== 'undefined') {
  //   return localStorage.getItem('chat-theme') || 'dark';
  // }
  return 'dark';
}

export default function App({ Component, pageProps }) {
  // Инициализируем состояние сразу правильным значением
  const [theme, setTheme] = useState(getInitialTheme);

  useEffect(() => {
    // Синхронизируем атрибут при изменении стейта в React
    document.documentElement.setAttribute('data-bs-theme', theme);
    localStorage.setItem('chat-theme', theme);
  }, [theme]);

  return (
    <AuthProvider>
      <Component {...pageProps} theme={theme} setTheme={setTheme} />
    </AuthProvider>
  );
}




// import { useEffect, useState } from 'react';
// import 'bootstrap/dist/css/bootstrap.min.css';
// import '../styles/theme.css';
// import { AuthProvider } from '../lib/auth-context';

// export default function App({ Component, pageProps }) {
//     const [theme, setTheme] = useState('dark');
    
//         useEffect(() => {
//             const saved = localStorage.getItem('chat-theme');
//             if (saved) setTheme(saved);
//         }, []);

//     useEffect(() => {
//         document.documentElement.setAttribute('data-bs-theme', theme);
//         localStorage.setItem('chat-theme', theme);
//     }, [theme]);

//     return (
//         <AuthProvider>
//             <Component {...pageProps} theme={theme} setTheme={setTheme} />
//         </AuthProvider>
//     );
// }




// import { useEffect, useState } from 'react';
// // import 'bootstrap/dist/css/bootstrap.min.css';
// // Вместо стандартного bootstrap:
// import 'bootswatch/dist/darkly/bootstrap.min.css';
// // import 'bootswatch/dist/lux/bootstrap.min.css';
// // import 'bootswatch/dist/flatly/bootstrap.min.css';
// import '../styles/theme.css';
// // Если понадобятся JS-компоненты (dropdown, modal и т.д.):
// // import 'bootstrap/dist/js/bootstrap.bundle.min.js';

// export default function App({ Component, pageProps }) {
//   const [theme, setTheme] = useState('light');

//   useEffect(() => {
//     // Применяем тему к <html>
//     document.documentElement.setAttribute('data-bs-theme', theme);
//     // Сохраняем выбор пользователя
//     localStorage.setItem('chat-theme', theme);
//   }, [theme]);

//   useEffect(() => {
//     const saved = localStorage.getItem('chat-theme');
//     if (saved) setTheme(saved);
//   }, []);

//   return <Component {...pageProps} theme={theme} setTheme={setTheme} />;
// }




// import 'bootstrap/dist/css/bootstrap.min.css';
// Если понадобятся JS-компоненты (dropdown, modal и т.д.):
// import 'bootstrap/dist/js/bootstrap.bundle.min.js';

// import '../styles/globals.css';

// export default function App({ Component, pageProps }) {
//   return <Component {...pageProps} />;
// }





// import { useEffect, useState } from 'react';
// import 'bootstrap/dist/css/bootstrap.min.css';

// export default function App({ Component, pageProps }) {
//   const [theme, setTheme] = useState('light');

//   useEffect(() => {
//     // Применяем тему к <html>
//     document.documentElement.setAttribute('data-bs-theme', theme);
//     // Сохраняем выбор пользователя
//     localStorage.setItem('chat-theme', theme);
//   }, [theme]);

//   useEffect(() => {
//     const saved = localStorage.getItem('chat-theme');
//     if (saved) setTheme(saved);
//   }, []);

//   return <Component {...pageProps} theme={theme} setTheme={setTheme} />;
// }











// import { useEffect, useState } from 'react';
// import { AuthProvider } from '../lib/auth-context';
// import UpdateButton from '../components/UpdateButton';

// // Безопасная функция для получения темы при первом рендере
// function getInitialTheme() {
//   return 'dark';
// }

// export default function App({ Component, pageProps }) {
//   const [theme, setTheme] = useState(getInitialTheme);

//   useEffect(() => {
//     document.documentElement.setAttribute('data-bs-theme', theme);
//     localStorage.setItem('chat-theme', theme);
//   }, [theme]);

//   return (
//     <AuthProvider>
//       <Component {...pageProps} theme={theme} setTheme={setTheme} />
//       <UpdateButton />
//     </AuthProvider>
//   );
// }




// import { useEffect, useState } from 'react';
// import { AuthProvider } from '../lib/auth-context';

// // Безопасная функция для получения темы при первом рендере
// function getInitialTheme() {
//   // if (typeof window !== 'undefined') {
//   //   return localStorage.getItem('chat-theme') || 'dark';
//   // }
//   return 'dark';
// }

// export default function App({ Component, pageProps }) {
//   // Инициализируем состояние сразу правильным значением
//   const [theme, setTheme] = useState(getInitialTheme);

//   useEffect(() => {
//     // Синхронизируем атрибут при изменении стейта в React
//     document.documentElement.setAttribute('data-bs-theme', theme);
//     localStorage.setItem('chat-theme', theme);
//   }, [theme]);

//   return (
//     <AuthProvider>
//       <Component {...pageProps} theme={theme} setTheme={setTheme} />
//     </AuthProvider>
//   );
// }




// import { useEffect, useState } from 'react';
// import 'bootstrap/dist/css/bootstrap.min.css';
// import '../styles/theme.css';
// import { AuthProvider } from '../lib/auth-context';

// export default function App({ Component, pageProps }) {
//     const [theme, setTheme] = useState('dark');
    
//         useEffect(() => {
//             const saved = localStorage.getItem('chat-theme');
//             if (saved) setTheme(saved);
//         }, []);

//     useEffect(() => {
//         document.documentElement.setAttribute('data-bs-theme', theme);
//         localStorage.setItem('chat-theme', theme);
//     }, [theme]);

//     return (
//         <AuthProvider>
//             <Component {...pageProps} theme={theme} setTheme={setTheme} />
//         </AuthProvider>
//     );
// }




// import { useEffect, useState } from 'react';
// // import 'bootstrap/dist/css/bootstrap.min.css';
// // Вместо стандартного bootstrap:
// import 'bootswatch/dist/darkly/bootstrap.min.css';
// // import 'bootswatch/dist/lux/bootstrap.min.css';
// // import 'bootswatch/dist/flatly/bootstrap.min.css';
// import '../styles/theme.css';
// // Если понадобятся JS-компоненты (dropdown, modal и т.д.):
// // import 'bootstrap/dist/js/bootstrap.bundle.min.js';

// export default function App({ Component, pageProps }) {
//   const [theme, setTheme] = useState('light');

//   useEffect(() => {
//     // Применяем тему к <html>
//     document.documentElement.setAttribute('data-bs-theme', theme);
//     // Сохраняем выбор пользователя
//     localStorage.setItem('chat-theme', theme);
//   }, [theme]);

//   useEffect(() => {
//     const saved = localStorage.getItem('chat-theme');
//     if (saved) setTheme(saved);
//   }, []);

//   return <Component {...pageProps} theme={theme} setTheme={setTheme} />;
// }




// import 'bootstrap/dist/css/bootstrap.min.css';
// Если понадобятся JS-компоненты (dropdown, modal и т.д.):
// import 'bootstrap/dist/js/bootstrap.bundle.min.js';

// import '../styles/globals.css';

// export default function App({ Component, pageProps }) {
//   return <Component {...pageProps} />;
// }





// import { useEffect, useState } from 'react';
// import 'bootstrap/dist/css/bootstrap.min.css';

// export default function App({ Component, pageProps }) {
//   const [theme, setTheme] = useState('light');

//   useEffect(() => {
//     // Применяем тему к <html>
//     document.documentElement.setAttribute('data-bs-theme', theme);
//     // Сохраняем выбор пользователя
//     localStorage.setItem('chat-theme', theme);
//   }, [theme]);

//   useEffect(() => {
//     const saved = localStorage.getItem('chat-theme');
//     if (saved) setTheme(saved);
//   }, []);

//   return <Component {...pageProps} theme={theme} setTheme={setTheme} />;
// }