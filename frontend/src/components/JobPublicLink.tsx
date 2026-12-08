import { useState } from 'react';
import { Check, Copy } from 'lucide-react';

/** The shareable public URL for a job (/jobs/:slug) with a copy button. */
export function JobPublicLink({ slug }: { slug: string }) {
  const [copied, setCopied] = useState(false);
  const url = `${window.location.origin}/jobs/${slug}`;

  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // clipboard unavailable (insecure context): the URL stays selectable
    }
  }

  return (
    <span className="job-public-link">
      <a href={`/jobs/${slug}`} target="_blank" rel="noreferrer">{url}</a>
      <button
        type="button"
        className="icon-btn"
        aria-label="Copy public link"
        title="Copy public link"
        onClick={() => void copy()}
      >
        {copied ? <Check size={12} /> : <Copy size={12} />}
      </button>
    </span>
  );
}
