import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import HomePage from './pages/Home';
import ActiveSessionPage from './pages/ActiveSession';
import SessionDetailPage from './pages/SessionDetail';
import UpdateBanner from './components/UpdateBanner';
import './App.css';

function App() {
  return (
    <>
      <UpdateBanner />
      <BrowserRouter>
        <Routes>
          <Route path="/" element={<HomePage />} />
          <Route path="/session/:sessionId/active" element={<ActiveSessionPage />} />
          <Route path="/session/:sessionId/detail" element={<SessionDetailPage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </BrowserRouter>
    </>
  );
}

export default App;
