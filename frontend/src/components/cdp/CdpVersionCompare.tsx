import { useMemo } from "react";
import type { CdpReportSnapshot } from "../../types/cdp";
import { comparePlans, type DiffPart, type FieldChange } from "../../utils/cdpCompare";

function Diff({ parts }: { parts: DiffPart[] }) {
  return (
    <p className="cdp-diff">
      {parts.map((p, i) =>
        p.kind === "same" ? (
          <span key={i}>{p.text}</span>
        ) : p.kind === "add" ? (
          <ins key={i} className="cdp-diff-add">
            <span className="sr-only">[added] </span>
            {p.text}
          </ins>
        ) : (
          <del key={i} className="cdp-diff-del">
            <span className="sr-only">[removed] </span>
            {p.text}
          </del>
        ),
      )}
    </p>
  );
}

function ChangeTable({ rows, left, right }: { rows: FieldChange[]; left: string; right: string }) {
  return (
    <div className="table-scroll">
      <table className="cdp-table cdp-compare-table">
        <thead>
          <tr>
            <th>Item</th>
            <th>{left}</th>
            <th>{right}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.label}>
              <td><strong>{r.label}</strong></td>
              <td className="cdp-compare-before">{r.before}</td>
              <td className="cdp-compare-after">{r.after}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Side-by-side differences between two versions of a plan (UI-052). */
export default function CdpVersionCompare({
  left,
  right,
}: {
  left: { title: string; snapshot: CdpReportSnapshot };
  right: { title: string; snapshot: CdpReportSnapshot };
}) {
  const c = useMemo(() => comparePlans(left.snapshot, right.snapshot), [left, right]);

  if (c.identical) {
    return <p className="muted">No differences between {left.title} and {right.title}.</p>;
  }

  return (
    <div className="cdp-compare">
      <p className="cdp-muted cdp-compare-legend">
        Showing what changed from <strong>{left.title}</strong> to <strong>{right.title}</strong>.{" "}
        <ins className="cdp-diff-add">Added text</ins> · <del className="cdp-diff-del">Removed text</del>
      </p>

      {c.fields.length > 0 && (
        <section>
          <h3 className="ing-sub-h">Study details</h3>
          <ChangeTable rows={c.fields} left={left.title} right={right.title} />
        </section>
      )}

      {(c.countriesAdded.length > 0 || c.countriesRemoved.length > 0) && (
        <section>
          <h3 className="ing-sub-h">Countries in the plan</h3>
          {c.countriesAdded.length > 0 && (
            <p>
              <strong>Added:</strong>{" "}
              {c.countriesAdded.map((x) => (
                <span key={x} className="badge low cdp-compare-chip">+ {x}</span>
              ))}
            </p>
          )}
          {c.countriesRemoved.length > 0 && (
            <p>
              <strong>Removed:</strong>{" "}
              {c.countriesRemoved.map((x) => (
                <span key={x} className="badge high cdp-compare-chip">− {x}</span>
              ))}
            </p>
          )}
        </section>
      )}

      {c.outlook.length > 0 && (
        <section>
          <h3 className="ing-sub-h">Enrollment outlook</h3>
          <ChangeTable rows={c.outlook} left={left.title} right={right.title} />
        </section>
      )}

      {(c.gapsAdded.length > 0 || c.gapsRemoved.length > 0) && (
        <section>
          <h3 className="ing-sub-h">Evidence gaps</h3>
          {c.gapsAdded.length > 0 && <p><strong>New gaps:</strong> {c.gapsAdded.join("; ")}</p>}
          {c.gapsRemoved.length > 0 && <p><strong>No longer listed:</strong> {c.gapsRemoved.join("; ")}</p>}
        </section>
      )}

      {c.texts.length > 0 && (
        <section>
          <h3 className="ing-sub-h">Text changes</h3>
          {c.texts.map((t) => (
            <div key={t.label} className="cdp-compare-text">
              <div className="cdp-kpi-label">{t.label}</div>
              <Diff parts={t.parts} />
            </div>
          ))}
        </section>
      )}

      {c.milestones.length > 0 && (
        <section>
          <h3 className="ing-sub-h">Milestones and decisions</h3>
          <ChangeTable rows={c.milestones} left={left.title} right={right.title} />
        </section>
      )}
    </div>
  );
}
