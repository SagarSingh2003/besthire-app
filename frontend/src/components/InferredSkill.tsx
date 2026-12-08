import { useState } from 'react';
import { Check, Plus } from 'lucide-react';
import { candidateApi } from '../api/endpoints';

type Props = {
  skill: string;
  /** Called after the skill was added so the caller can refetch and recalculate fits. */
  onAdded?: () => void;
};

/**
 * An inferred skill chip that adds the skill to the candidate's profile on
 * click - even when it is not in their resume - and then lets the caller
 * refresh the fit data.
 */
export function InferredSkill({ skill, onAdded }: Props) {
  const [busy, setBusy] = useState(false);
  const [added, setAdded] = useState(false);
  const [failed, setFailed] = useState(false);

  async function add() {
    if (busy || added) return;
    setBusy(true);
    setFailed(false);
    try {
      const { profile } = await candidateApi.profile();
      const exists = profile.skills.some((s) => s.toLowerCase() === skill.toLowerCase());
      if (!exists) {
        await candidateApi.updateProfile({ skills: [...profile.skills, skill] });
      }
      setAdded(true);
      onAdded?.();
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <button
      type="button"
      className={`tag inferred addable${added ? ' added' : ''}`}
      onClick={() => void add()}
      disabled={busy || added}
      title={
        failed
          ? 'Could not add that skill - try again'
          : added
            ? 'Added to your skills'
            : 'Add to your skills'
      }
    >
      {skill}
      {added ? <Check size={10} /> : <Plus size={10} />}
    </button>
  );
}
