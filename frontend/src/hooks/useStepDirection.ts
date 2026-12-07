import { useRef } from "react";

export type StepDirection = "forward" | "back" | "none";

/**
 * Which way the user just moved through an ordered list of steps, so the
 * incoming step can slide in from that side (UI improvement plan, item 11).
 *
 * Worked out during render (not in an effect) so the very first frame of the
 * new step already has the right direction. It only changes when `current`
 * changes, so StrictMode's double render and unrelated re-renders keep it.
 */
export function useStepDirection<T>(current: T, order: readonly T[]): StepDirection {
  const last = useRef<{ step: T; direction: StepDirection }>({ step: current, direction: "none" });

  if (last.current.step !== current) {
    const from = order.indexOf(last.current.step);
    const to = order.indexOf(current);
    last.current = {
      step: current,
      direction: from === -1 || to === -1 || from === to ? "none" : to > from ? "forward" : "back",
    };
  }

  return last.current.direction;
}
