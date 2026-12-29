// A text field bound to a value the main process owns: typing updates the field at once and
// sends the new value; the state's value replaces the field's only while it is not focused, so
// a round trip never moves the caret.
import { useEffect, useRef, useState, type ChangeEvent } from 'react';

export interface DraftProps {
  value: string;
  onChange: (e: ChangeEvent<HTMLInputElement>) => void;
  onFocus: () => void;
  onBlur: () => void;
}

export function useDraft(value: string, commit: (v: string) => void): DraftProps {
  const [draft, setDraft] = useState(value);
  const focused = useRef(false);
  useEffect(() => { if (!focused.current) setDraft(value); }, [value]);
  return {
    value: draft,
    onChange: (e) => { setDraft(e.target.value); commit(e.target.value); },
    onFocus: () => { focused.current = true; },
    onBlur: () => { focused.current = false; setDraft(value); },
  };
}
