import { useEffect, useRef, useState, type FormEvent } from "react";
import { usePipelineSelect } from "../../hooks/usePipeline";
import ParametersFormFields from "./ParametersFormFields";

export default function EditParametersModal({
  onClose,
}: {
  onClose: () => void;
}) {
  const { form, runAnalysis, setForm } = usePipelineSelect((s) => ({ form: s.form, runAnalysis: s.runAnalysis, setForm: s.setForm }));
  // Edits go to this local copy. The shared pipeline form is only updated on submit,
  // so Cancel, Escape and a backdrop click all discard the draft. The modal unmounts
  // on close, so the draft starts fresh from the current form each time it opens.
  const [draft, setDraft] = useState(form);
  const dialogRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    dialogRef.current?.focus();
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  function handleStart(e: FormEvent) {
    e.preventDefault();
    setForm(draft);
    onClose();
    runAnalysis(draft);
  }

  return (
    <div className="run-modal-backdrop" onClick={onClose}>
      <div
        className="run-modal edit-parameters-modal"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label="Edit Parameters"
        ref={dialogRef}
        tabIndex={-1}
      >
        <ParametersFormFields
          onSubmit={handleStart}
          title="Edit Parameters"
          submitLabel="Start Analysis"
          onClose={onClose}
          draft={draft}
          setDraft={setDraft}
        />
      </div>
    </div>
  );
}