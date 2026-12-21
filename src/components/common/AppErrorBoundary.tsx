import React from 'react';
import { RefreshCw, Shield } from 'lucide-react';

interface AppErrorBoundaryProps {
  children: React.ReactNode;
}

interface AppErrorBoundaryState {
  hasError: boolean;
}

/**
 * ErrorBoundary global care previne ecranul negru la erori neprinse
 * sau la chunk-uri lazy expirate după un deploy nou.
 */
export class AppErrorBoundary extends React.Component<
  AppErrorBoundaryProps,
  AppErrorBoundaryState
> {
  constructor(props: AppErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError(): AppErrorBoundaryState {
    return { hasError: true };
  }

  componentDidCatch(error: Error, errorInfo: React.ErrorInfo): void {
    console.error('[AppErrorBoundary] Eroare neprinsă în aplicație:', error, errorInfo);
  }

  handleReload = (): void => {
    if (typeof window !== 'undefined') {
      window.location.reload();
    }
  };

  render(): React.ReactNode {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-[#14161d] text-slate-100 flex items-center justify-center p-4">
          <div className="w-full max-w-sm rounded-3xl bg-[#1a1d26] border border-slate-800 shadow-2xl p-6 text-center space-y-4">
            <div className="w-12 h-12 mx-auto rounded-2xl bg-emerald-500/15 border border-emerald-500/35 flex items-center justify-center">
              <Shield className="w-6 h-6 text-emerald-400" />
            </div>

            <div className="space-y-1.5">
              <h1 className="text-base font-extrabold text-white leading-snug">
                Aplicația a fost actualizată sau a apărut o eroare temporară
              </h1>
              <p className="text-xs text-slate-400 leading-relaxed">
                Apasă butonul de mai jos pentru a reîncărca cea mai nouă versiune SuperManager.
              </p>
            </div>

            <button
              type="button"
              onClick={this.handleReload}
              className="w-full py-3 px-4 rounded-2xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-extrabold text-xs uppercase tracking-wider shadow-lg shadow-emerald-500/20 transition-all inline-flex items-center justify-center gap-2 active:scale-95 cursor-pointer"
            >
              <RefreshCw className="w-4 h-4 stroke-[2.5]" />
              <span>Reîncarcă aplicația</span>
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
