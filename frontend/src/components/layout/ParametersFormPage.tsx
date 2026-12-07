import { useState, type FormEvent } from "react";
import { usePipelineSelect } from "../../hooks/usePipeline";
import ParametersFormFields from "./ParametersFormFields";
import AIRegionPrediction from "../prediction/AIRegionPrediction";
import TopBar from "./TopBar";
import HistoryModal from "../runs/HistoryModal";
import CdpParamsBanner from "../cdp/CdpParamsBanner";

export default function ParametersFormPage({
  onEnterDashboard,
  onGoToLanding,
  onBackToCdp,
  onOpenDataIngestion,
}: {
  onEnterDashboard: () => void;
  onGoToLanding?: () => void;
  onOpenDataIngestion?: () => void;
  /** Passed only when the user came from the CDP workflow; shows the auto-fill banner. */
  onBackToCdp?: () => void;
}) {
  const { form, meta, setForm, runAnalysis } = usePipelineSelect((s) => ({ form: s.form, meta: s.meta, setForm: s.setForm, runAnalysis: s.runAnalysis }));
  const [historyOpen, setHistoryOpen] = useState(false);

  function handleStart(e: FormEvent) {
    e.preventDefault();
    onEnterDashboard();
    runAnalysis(form);
  }

  return (
    <div className="params-page">
      <TopBar
        onOpenHistory={() => setHistoryOpen(true)}
        onEditParameters={() => {}}
        showEditParameters={false}
        onGoToLanding={onGoToLanding}
        onOpenDataIngestion={onOpenDataIngestion}
      />
      <div className="params-page-inner">
        {onBackToCdp && <CdpParamsBanner onBackToCdp={onBackToCdp} />}
        <div className="card params-page-card">
          <div className="params-page-columns">
            <div className="params-form-col">
              <ParametersFormFields onSubmit={handleStart} />
            </div>
            <div className="params-predict-col">
              <div className="params-predict-card">
                <AIRegionPrediction
                  form={form}
                  disabled={!meta}
                  onApply={(region, country) =>
                    setForm((f) => ({
                      ...f,
                      regions: [`${region}||${country}`],
                    }))
                  }
                />
              </div>
            </div>
          </div>
        </div>
      </div>

      {historyOpen && <HistoryModal onClose={() => setHistoryOpen(false)} />}
    </div>
  );
}
