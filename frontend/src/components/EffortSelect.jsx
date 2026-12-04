import { EFFORTS } from '../lib/hooks.js';

// Effort level picker, shown next to every model picker. '' = "default" (no --effort flag is sent).
export default function EffortSelect({ value, onChange, disabled, style }) {
  return <select value={value || ''} disabled={disabled} style={style} onChange={(e) => onChange(e.target.value)} title="Effort (how hard the model thinks)">
    <option value="">Effort: default</option>{EFFORTS.map((e) => <option key={e} value={e}>{e}</option>)}</select>;
}
