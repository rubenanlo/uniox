/**
 * An undoable step that ends exactly one way: undone (`run`) or settled
 * (`settle`, its Undo window closed without an undo). Whichever comes first
 * wins; the other is then a no-op. Lets follow-up work, such as starting the
 * Claude routine, wait until an Undo can no longer happen.
 */
export interface Settling {
  run(): void;
  settle(): void;
}

export function settleOnce(run: () => void, onSettled?: () => void): Settling {
  let done = false;
  return {
    run: () => {
      if (done) return;
      done = true;
      run();
    },
    settle: () => {
      if (done) return;
      done = true;
      onSettled?.();
    },
  };
}
