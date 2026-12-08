import { useState } from 'react';
import { Plus, X } from 'lucide-react';

type Props = {
  skills: string[];
  onChange: (skills: string[]) => void;
  placeholder?: string;
};

/** Chip editor shared by the profile page and search settings. */
export function SkillEditor({ skills, onChange, placeholder = 'Add a skill' }: Props) {
  const [draft, setDraft] = useState('');

  function add() {
    const value = draft.trim();
    if (!value) return;
    if (!skills.some((skill) => skill.toLowerCase() === value.toLowerCase())) {
      onChange([...skills, value]);
    }
    setDraft('');
  }

  return (
    <>
      <div className="skill-editor">
        {skills.map((skill) => (
          <span className="skill-chip" key={skill}>
            {skill}
            <button
              type="button"
              aria-label={`Remove ${skill}`}
              onClick={() => onChange(skills.filter((s) => s !== skill))}
            >
              <X size={10} />
            </button>
          </span>
        ))}
      </div>
      <div className="skill-add">
        <input
          value={draft}
          placeholder={placeholder}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault();
              add();
            }
          }}
        />
        <button type="button" className="btn ghost" onClick={add}>
          <Plus size={13} /> Add
        </button>
      </div>
    </>
  );
}
