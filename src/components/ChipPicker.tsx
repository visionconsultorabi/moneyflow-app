import { useState } from 'react';

interface ChipOption {
  id: string;
  name: string;
  icon?: string;
}

interface ChipPickerProps {
  label: string;
  /** Ordenadas de más a menos usada: solo se muestran las primeras hasta tocar "Ver más". */
  options: ChipOption[];
  selectedId: string;
  onChange: (id: string) => void;
  visible: number;
  /** Aclaración junto al título, por ejemplo cuando la opción se eligió sola. */
  hint?: string;
}

export function ChipPicker({ label, options, selectedId, onChange, visible, hint }: ChipPickerProps) {
  const [expanded, setExpanded] = useState(false);

  let shown = options;
  if (!expanded && options.length > visible + 1) {
    shown = options.slice(0, visible);
    // La elegida siempre tiene que estar a la vista
    const selected = options.find(o => o.id === selectedId);
    if (selected && !shown.includes(selected)) shown = [...shown.slice(0, -1), selected];
  }

  return (
    <div role="group" aria-label={label}>
      <div className="quick-label">
        {label}
        {hint && <span className="quick-hint">{hint}</span>}
      </div>
      <div className="chips">
        {shown.map(option => (
          <button
            key={option.id}
            type="button"
            className={`chip ${option.id === selectedId ? 'selected' : ''}`}
            aria-pressed={option.id === selectedId}
            onClick={() => onChange(option.id)}
          >
            {option.icon && <span aria-hidden="true">{option.icon}</span>}
            {option.name}
          </button>
        ))}
        {(expanded || shown.length < options.length) && (
          <button type="button" className="chip chip-more" onClick={() => setExpanded(e => !e)}>
            {expanded ? 'Ver menos' : `Ver más (${options.length - shown.length})`}
          </button>
        )}
      </div>
    </div>
  );
}
