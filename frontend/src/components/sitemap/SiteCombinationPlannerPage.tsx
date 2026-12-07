import SiteCombinationPlanner from "../prediction/SiteCombinationPlanner";
import { useActiveSiteMap } from "../../context/SiteMapContext";
import { usePipelineSelect } from "../../hooks/usePipeline";

export default function SiteCombinationPlannerPage() {
  const {
    indication,
    country,
    setCountry,
    selectedCountries,
    loading,
    allSites,
  } = useActiveSiteMap();
  const {
    form,
  } = usePipelineSelect((s) => ({
    form: s.form,
  }));
  const defaultTargetEnrollment =
    typeof form.sampleSize === "number" && form.sampleSize > 0
      ? form.sampleSize
      : undefined;

  return (
    <SiteCombinationPlanner
      indication={indication}
      country={country}
      selectedCountries={selectedCountries}
      onCountryChange={setCountry}
      countrySearchLoading={loading}
      sites={allSites}
      defaultTargetEnrollment={defaultTargetEnrollment}
    />
  );
}