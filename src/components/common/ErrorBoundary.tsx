import React, { Component, ErrorInfo, ReactNode } from 'react';
import { AlertTriangle, RefreshCw, RotateCcw } from 'lucide-react';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  error: Error | null;
  showDetails: boolean;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = {
      hasError: false,
      error: null,
      showDetails: false,
    };
  }

  static getDerivedStateFromError(error: Error): Partial<ErrorBoundaryState> {
    return {
      hasError: true,
      error,
    };
  }

  componentDidCatch(error: Error, errorInfo: ErrorInfo): void {
    console.error('EquipStock Pro unexpected UI error:', error, errorInfo);
  }

  private handleRetry = (): void => {
    this.setState({
      hasError: false,
      error: null,
      showDetails: false,
    });
  };

  private handleReload = (): void => {
    if (typeof window !== 'undefined') {
      window.location.reload();
    }
  };

  render(): ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    const message =
      this.state.error?.message || 'Une erreur inattendue est survenue lors de l’affichage.';

    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4">
        <div className="max-w-lg w-full bg-white border border-slate-200 rounded-2xl shadow-lg overflow-hidden">
          <div className="px-6 py-5 bg-slate-900 text-white flex items-center gap-3">
            <div className="p-2.5 rounded-xl bg-amber-500/20 text-amber-400 shrink-0">
              <AlertTriangle className="w-5 h-5" />
            </div>
            <div>
              <h1 className="text-base font-bold">Incident d’affichage détecté</h1>
              <p className="text-xs text-slate-300 mt-0.5">
                Vos données locales et Cloud restent intactes.
              </p>
            </div>
          </div>

          <div className="p-6 space-y-4">
            <p className="text-sm text-slate-700 leading-relaxed">
              Une erreur inattendue a interrompu l’écran en cours. Vous pouvez réessayer sans perdre
              vos opérations déjà enregistrées ou recharger l’application.
            </p>

            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={this.handleRetry}
                className="px-4 py-2.5 bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold rounded-xl inline-flex items-center gap-2 transition-colors"
              >
                <RotateCcw className="w-4 h-4" />
                <span>Réessayer</span>
              </button>
              <button
                type="button"
                onClick={this.handleReload}
                className="px-4 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold rounded-xl inline-flex items-center gap-2 transition-colors"
              >
                <RefreshCw className="w-4 h-4" />
                <span>Recharger l’application</span>
              </button>
              <button
                type="button"
                onClick={() => this.setState((prev) => ({ showDetails: !prev.showDetails }))}
                className="px-3 py-2 text-xs font-semibold text-slate-500 hover:text-slate-800 transition-colors"
              >
                {this.state.showDetails ? 'Masquer les détails' : 'Détails techniques'}
              </button>
            </div>

            {this.state.showDetails && (
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl text-[11px] font-mono text-slate-700 break-words max-h-40 overflow-y-auto">
                {message}
              </div>
            )}
          </div>
        </div>
      </div>
    );
  }
}
