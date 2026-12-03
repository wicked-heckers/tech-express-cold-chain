import { cn } from './lib/cn';

/**
 * Minimal bootstrap shell root for TX-BPH-02 BioShield East.
 */
export function App() {
  return (
    <div className="min-h-screen flex bg-slate-50 text-slate-900">
      <aside className="w-64 shrink-0 bg-slate-950 text-slate-100 border-r border-slate-800 p-5 flex flex-col justify-between">
        <div>
          <p className="text-xs font-mono uppercase tracking-widest text-emerald-500">
            Control Tower
          </p>
          <h1 className="mt-1 text-base font-semibold tracking-tight text-white">
            TX-BPH-02 BioShield East
          </h1>
        </div>
        <div className="text-xs text-slate-400 font-mono tabular-telemetry">
          SYS_INIT :: READY
        </div>
      </aside>

      <main className={cn('flex-1 p-8 clinical-grid')}>
        <div className="max-w-3xl rounded-xl border border-slate-200 bg-white p-6 shadow-xs">
          <p className="text-xs font-mono uppercase tracking-wider text-slate-500">
            Biologic Cold Chain Failure Risk Prediction
          </p>
          <h2 className="mt-1 text-xl font-semibold text-slate-950">
            Workspace Initialized
          </h2>
          <p className="mt-2 text-sm text-slate-600">
            Eastern India cold chain telemetry shell is ready for route, biologic, and GxP modules.
          </p>
        </div>
      </main>
    </div>
  );
}

export default App;
