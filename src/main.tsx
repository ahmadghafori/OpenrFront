import React from 'react';
import ReactDOM from 'react-dom/client';
import { ConfigProvider, theme } from 'antd';
import faIR from 'antd/locale/fa_IR';
import 'dayjs/locale/fa';
import App from './App';
import './styles.css';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ConfigProvider direction="rtl" locale={faIR} theme={{ algorithm: theme.defaultAlgorithm, token: { colorPrimary: '#635bff', borderRadius: 12, fontFamily: 'Vazirmatn, Tahoma, sans-serif' } }}>
      <App />
    </ConfigProvider>
  </React.StrictMode>
);