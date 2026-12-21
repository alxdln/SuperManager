import React from 'react';
import { FantasyProvider } from './context/FantasyContext';
import { MobileShell } from './components/common/MobileShell';
import { AppErrorBoundary } from './components/common/AppErrorBoundary';

export default function App() {
  return (
    <AppErrorBoundary>
      <FantasyProvider>
        <MobileShell />
      </FantasyProvider>
    </AppErrorBoundary>
  );
}
