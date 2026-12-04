import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';

export interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

/**
 * Top-level React error boundary preventing full-app white screens on runtime
 * chart, WebGL map, or unexpected telemetry payload errors.
 */
export class ErrorBoundary extends Component<
  ErrorBoundaryProps,
  ErrorBoundaryState
> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      message: error?.message || 'Unexpected control-tower rendering error',
    };
  }

  componentDidCatch(_error: Error, _errorInfo: ErrorInfo): void {
    // Error details captured cleanly in fallback UI state
  }

  private handleReset = () => {
    this.setState({ hasError: false, message: '' });
  };

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen flex items-center justify-center bg-slate-50 p-6">
          <div className="max-w-md w-full rounded-xl border border-red-200 bg-white p-6 shadow-md space-y-4">
            <div className="flex items-start gap-3">
              <AlertTriangle
                className="h-5 w-5 text-[#DC2626] shrink-0 mt-0.5"
                aria-hidden="true"
              />
              <div>
                <h1 className="text-base font-bold text-slate-950">
                  Control Tower Recovery View
                </h1>
                <p className="mt-1 text-xs text-slate-700 leading-relaxed">
                  {this.state.message}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={this.handleReset}
              className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              Reload Control Tower
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
