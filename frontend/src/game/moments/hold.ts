/* Holding the moment queue.

   A place in the middle of its own small drama (a line in the water, a card
   still face down, the rush clock running) asks the stage to wait: the
   trophy plaque or the rank-up then lands after the reveal it belongs to,
   not on top of it. Nothing is dropped; the queue plays when the hold lifts.

     useEffect(() => holdMoments("cast"), []);          // for as long as mounted
     const off = holdMoments("rush"); ... off();         // or by hand            */
import { create } from "zustand";

export const useMomentHold = create<{ keys: string[] }>(() => ({ keys: [] }));

export function holdMoments(key: string): () => void {
  useMomentHold.setState((s) => (s.keys.includes(key) ? s : { keys: [...s.keys, key] }));
  return () => useMomentHold.setState((s) => ({ keys: s.keys.filter((k) => k !== key) }));
}
