import { useRef, useState } from "react";
import { useWorkflowStore } from "../../store/workflowStore";
import { extractProtocol, preloadDocumentReaders, readDocumentText } from "../../services/cdp.service";
import { mergeExtractionIntoCdp } from "../../utils/cdpMerge";
import { AiProgress, AiSourceChip, CdpSection } from "./CdpUi";
import type { CdpDocumentKind } from "../../types/cdp";
import { AppIcon } from "../ui/Icons";
import { useAbortable, isAbortError } from "../../hooks/useAbortable";
import ErrorBanner from "../ui/ErrorBanner";

const KINDS: { kind: CdpDocumentKind; label: string; accept: string; noun: string }[] = [
  { kind: "pdf", label: "Protocol PDF", accept: ".pdf,application/pdf", noun: "protocol PDF" },
  {
    kind: "word",
    label: "Word Document",
    accept: ".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    noun: "Word document (.docx)",
  },
  { kind: "text", label: "Text File", accept: ".txt,.md,text/plain,text/markdown", noun: "text file" },
  { kind: "pasted", label: "Paste Protocol Text", accept: "", noun: "text" },
];

const EXTRACT_STEPS = [
  "Reading the document",
  "Finding study design, phase and indication",
  "Extracting enrollment, sites and duration",
  "Extracting endpoints and eligibility criteria",
  "Mapping geography and strategic objectives",
];

/**
 * Option A of the unified CDP screen. Upload or paste a document, then click
 * "Extract Details". Nothing is filled in until the user asks for it.
 */
export default function ProtocolUploadPanel() {
  const doc = useWorkflowStore((s) => s.sourceDocument);
  const setDoc = useWorkflowStore((s) => s.setSourceDocument);
  const extraction = useWorkflowStore((s) => s.extraction);
  const setExtraction = useWorkflowStore((s) => s.setExtraction);
  const setCdpData = useWorkflowStore((s) => s.setCdpData);
  const [kind, setKind] = useState<CdpDocumentKind>(doc?.kind ?? "pdf");
  const [reading, setReading] = useState(false);
  const [pct, setPct] = useState(0);
  const [extracting, setExtracting] = useState(false);
  const { begin, cancel } = useAbortable();
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{ applied: string[]; kept: string[] } | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const meta = KINDS.find((k) => k.kind === kind)!;

  async function handleFile(file: File) {
    setError(null);
    setResult(null);
    setReading(true);
    setPct(0);
    try {
      const text = await readDocumentText(file, setPct);
      if (text.trim().length < 40) {
        throw new Error("Very little text was found. The file may be a scanned image, so paste the text instead.");
      }
      setDoc({ kind, fileName: file.name, text, extracted: false });
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setReading(false);
    }
  }

  async function extractDetails() {
    if (!doc) return;
    setError(null);
    setResult(null);
    const signal = begin();
    setExtracting(true);
    try {
      const x = await extractProtocol(doc.text, doc.fileName ?? undefined, signal);
      const s = useWorkflowStore.getState();
      const { cdp, applied } = mergeExtractionIntoCdp(s.cdpData, x, s.manualFields);
      setExtraction(x);
      setCdpData(cdp);
      setDoc({ ...doc, extracted: true });
      setResult({ applied, kept: s.manualFields });
    } catch (err) {
      if (!isAbortError(err)) setError((err as Error).message);
    } finally {
      setExtracting(false);
    }
  }

  const canExtract = !!doc && doc.text.trim().length >= 40 && !reading && !extracting;

  return (
    <CdpSection
      title="Option A · Upload Protocol"
      subtitle="Upload or paste a document, then click Extract Details to fill in the form below"
      icon={<AppIcon name="file" />}
      className="cdp-upload-section"
      actions={extraction ? <AiSourceChip llm={extraction.method === "llm" ? extraction.llm : "heuristic"} /> : undefined}
    >
      <div className="view-toggle cdp-mode-toggle" role="tablist" aria-label="Document type">
        {KINDS.map((k) => (
          <button
            key={k.kind}
            type="button"
            role="tab"
            aria-selected={kind === k.kind}
            className={`view-toggle-btn${kind === k.kind ? " active" : ""}`}
            onClick={() => setKind(k.kind)}
          >
            {k.label}
          </button>
        ))}
      </div>

      {kind === "pasted" ? (
        <textarea
          className="cdp-textarea cdp-paste-area"
          placeholder="Paste the protocol or synopsis text: title, sponsor, design, eligibility, endpoints, sites, duration…"
          value={doc?.kind === "pasted" ? doc.text : ""}
          onChange={(e) => {
            setResult(null);
            setDoc(e.target.value.trim() ? { kind: "pasted", fileName: null, text: e.target.value, extracted: false } : null);
          }}
        />
      ) : doc && doc.kind !== "pasted" ? (
        <div className="cdp-upload-file">
          <span className="cdp-upload-file-icon" aria-hidden="true"><AppIcon name={doc.kind === "word" ? "edit" : "file"} /></span>
          <div className="cdp-upload-file-main">
            <strong title={doc.fileName ?? undefined}>{doc.fileName}</strong>
            <span className="cdp-muted">
              {KINDS.find((k) => k.kind === doc.kind)?.label} · {doc.text.length.toLocaleString()} characters read
              {doc.extracted ? " · details extracted" : " · ready to extract"}
            </span>
          </div>
          <button type="button" className="save-run-btn" onClick={() => fileRef.current?.click()} disabled={extracting}>
            Replace
          </button>
          <button
            type="button"
            className="cdp-icon-btn"
            aria-label="Remove document"
            onClick={() => {
              setDoc(null);
              setResult(null);
            }}
            disabled={extracting}
          >
            ×
          </button>
        </div>
      ) : (
        <div
          className={`cdp-dropzone cdp-dropzone--hero${dragOver ? " cdp-dropzone--over" : ""}`}
          onDragOver={(e) => {
            e.preventDefault();
            setDragOver(true);
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragOver(false);
            const f = e.dataTransfer.files?.[0];
            if (f) handleFile(f);
          }}
          onClick={() => fileRef.current?.click()}
          role="button"
          tabIndex={0}
          aria-label={`Upload ${meta.noun}`}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              fileRef.current?.click();
            }
          }}
        >
          <div className="cdp-dropzone-icon" aria-hidden="true"><AppIcon name="upload" /></div>
          <div className="cdp-dropzone-title">
            {reading ? `Reading document… ${pct}%` : `Drag & drop your ${meta.noun} here`}
          </div>
          <div className="cdp-muted">
            or <span className="cdp-link-text">browse files</span> · PDF, Word (.docx) or text, up to 15 MB
          </div>
          {reading && (
            <div className="cdp-ai-progress-track" style={{ marginTop: 10 }}>
              <span className="cdp-ai-progress-fill" style={{ width: `${pct}%` }} />
            </div>
          )}
        </div>
      )}
      <input
        ref={fileRef}
        type="file"
        hidden
        accept={meta.accept || ".pdf,.docx,.txt,.md"}
        // The picker is opening: start fetching the PDF/Word readers while the user chooses a file.
        onClick={preloadDocumentReaders}
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) handleFile(f);
          e.target.value = "";
        }}
      />

      <div className="cdp-extract-row">
        <button type="button" className="btn-primary cdp-extract-btn" onClick={extractDetails} disabled={!canExtract}>
          <AppIcon name="sparkle" />
          {extracting ? "Extracting…" : doc?.extracted ? "Extract Details Again" : "Extract Details"}
        </button>
        <span className="cdp-muted">
          {doc ? "AI reads the document and fills in the form below. You can edit every field afterwards." : "Upload or paste a document to enable extraction."}
        </span>
      </div>

      {error && <ErrorBanner message={error} onRetry={doc ? extractDetails : undefined} onDismiss={() => setError(null)} />}

      <AiProgress title="Extracting protocol details" steps={EXTRACT_STEPS} active={extracting} onCancel={cancel} />

      {result && !extracting && (
        <div className="cdp-extract-result">
          <div className="cdp-extract-result-head">
            <span className="badge low"><AppIcon name="check" /> {result.applied.length} field(s) filled from the document</span>
          </div>
          <div className="cdp-tag-row">
            {result.applied.map((f) => (
              <span key={f} className="cdp-tag cdp-tag--accent"><AppIcon name="check" /> {f}</span>
            ))}
          </div>
          {result.kept.length > 0 && (
            <p className="cdp-muted" style={{ marginTop: 6 }}>
              {result.kept.length} field(s) you entered by hand were kept instead of the extracted values.
            </p>
          )}
          {extraction?.warnings.map((w) => (
            <p key={w} className="warning-text" style={{ marginTop: 6 }}><AppIcon name="alert" /> {w}</p>
          ))}
        </div>
      )}

      <p className="cdp-muted cdp-privacy-note">
        Files are read in your browser; only the extracted text is sent to the platform's backend for AI extraction. Do not upload
        documents that contain patient-identifiable data.
      </p>
    </CdpSection>
  );
}
