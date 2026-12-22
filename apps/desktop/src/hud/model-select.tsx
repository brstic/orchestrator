import { useState } from 'react';
import { MODEL_CHOICES, MODEL_VERSIONS, modelNeeds, type Host } from '@orchestrator/contracts';
import { useOffice } from '../lib/store.ts';
import { Select } from './select.tsx';

const OTHER = '\u0000other';
const KEEP = '\u0000keep';

/** The account's own service: Claude's exact versions are offered only where Claude itself answers. */
export function useIsClaude(hostId: string | null | undefined, configDir: string): boolean {
  const accounts = useOffice((s) => s.accounts);
  return (accounts.find((a) => a.hostId === hostId && (a.configDir ?? '') === configDir)?.provider ?? 'anthropic') === 'anthropic';
}

/**
 * Which Claude model (docs/ACCOUNTS.md, "Which model"): by name — the version Claude Code picks for it now — or an
 * exact version, which stays; or any other, typed. The same list in Hire, Settings and Who is on what. A version the
 * machine's Claude Code is too old for says so here, and the office refuses it in words (it asks the machine anew).
 * `many`: it sets something for several people, so it shows no value of its own.
 */
export function ModelSelect({ value, onChange, host, claude = true, label, className, brief, many }: { value: string; onChange: (model: string) => void; host?: Host; claude?: boolean; label: string; className?: string; brief?: boolean; many?: boolean }) {
  const versions = claude ? MODEL_VERSIONS : [];
  const known = !value || [...MODEL_CHOICES, ...versions].some((m) => m.value === value);
  const [other, setOther] = useState(false);
  const [typed, setTyped] = useState('');
  // Open while it is being typed in, also when what stands there is empty or on the list for a moment; a value that
  // came from elsewhere (Discard) closes it.
  const typing = many ? other : !known || (other && typed === value);
  return (
    <div className="model-select">
      <Select
        className={className}
        aria-label={label}
        value={typing ? OTHER : many ? KEEP : value}
        onChange={(ev) => {
          const v = ev.target.value;
          if (v === KEEP) return;
          setOther(v === OTHER);
          if (v !== OTHER) onChange(v);
          else setTyped(many ? '' : value);
        }}
      >
        {many && <option value={KEEP}>Model…</option>}
        <option value="">{brief ? 'Default' : 'Default — what their Claude account uses'}</option>
        <optgroup label="By name — follows Claude Code">
          {MODEL_CHOICES.map((c) => (
            <option key={c.value} value={c.value}>
              {brief ? c.label : `${c.label} — ${c.what}`}
            </option>
          ))}
        </optgroup>
        {versions.length > 0 && (
          <optgroup label="Exact version — stays">
            {versions.map((m) => {
              const needs = modelNeeds(m.value, host?.info?.claudeVersion);
              return (
                <option key={m.value} value={m.value}>
                  {needs ? `${m.label} — needs Claude Code ${needs}` : m.label}
                </option>
              );
            })}
          </optgroup>
        )}
        <option value={OTHER}>Another model…</option>
      </Select>
      {typing && (
        <input
          value={many ? typed : value}
          onChange={(ev) => {
            setOther(true);
            setTyped(ev.target.value);
            // For many, an empty box is "not said yet", not "put them all on Default".
            if (!many || ev.target.value.trim()) onChange(ev.target.value);
          }}
          className="mono"
          placeholder="claude-…"
          title="A model's full ID, as Claude Code takes it"
          spellCheck={false}
          aria-label={label === 'Model' ? 'Model name' : `${label}: full name`}
        />
      )}
    </div>
  );
}
