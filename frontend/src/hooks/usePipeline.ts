import { usePipelineSelect } from "../store/pipelineStore";

export { usePipelineSelect, usePipelineStore, pipelineDerived } from "../store/pipelineStore";
export type { PipelineStore } from "../store/pipelineStore";

/** Compatibility shim: returns the whole store, like the old context hook. */
export function usePipeline() {
  return usePipelineSelect((s) => s);
}