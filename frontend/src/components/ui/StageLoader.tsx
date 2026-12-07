import CenteredLayer from "./CenteredLayer";

/** Spinner + label, always shown in the centre of the screen. */
export default function StageLoader({ label }: { label: string }) {
  return (
    <CenteredLayer>
      <div className="stage-loader stage-loader--floating" role="status" aria-live="polite">
        <span className="stage-loader-spinner" aria-hidden="true" />
        <span className="stage-loader-text">{label}</span>
      </div>
    </CenteredLayer>
  );
}
