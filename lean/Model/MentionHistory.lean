import Model.WorkspaceBudget

/-!
Source read at cd7d916271d79276fc224de4ff04712de8bb55be plus local changes.
src/canvas/blocks/PromptEditor.tsx:106-122, guardHistory and its skipped count.
One mounted editor receives sequential, cancelable beforeinput events without
reentry. The boundary holds when a mention edit exists, is not awaiting redo
and its saved text equals the editor text. The browser chooses the event order.

## Approximations

- exact `Action` src/canvas/blocks/PromptEditor.tsx:113-114: only historyUndo and historyRedo have distinct effects. Other input types are grouped.
- exact `guardHistory` src/canvas/blocks/PromptEditor.tsx:111-118: the boundary is supplied as a Boolean. The model checks cancellation and the new count, assuming the three boundary checks have the supplied result.
- under `guardHistory` src/canvas/blocks/PromptEditor.tsx:115-117: DOM text extraction, keyboard dispatch and noncancelable events are outside the model.
- divergent `guardHistory` src/canvas/blocks/PromptEditor.tsx:117: Int follows binary64 addition for integer counts and results through 2^53 - 1. Traces exceeding that range have no rounding guarantee.
-/
namespace MentionHistory

inductive Action where
  | undo | redo | other
deriving Repr, DecidableEq, Inhabited

/-- src/canvas/blocks/PromptEditor.tsx:111-118. Return preventDefault and the next skipped count. -/
def guardHistory (skipped : Int) (action : Action) (boundary : Bool) : Bool × Int :=
  let undo := action == .undo
  let redo := skipped > 0 && action == .redo
  if (undo || redo) && boundary then
    (true, skipped + (if undo then 1 else -1))
  else (false, 0)

def Correct (n : Nat) (action : Action) (boundary : Bool) : Prop :=
  guardHistory n action boundary =
    match action, boundary, n with
    | .undo, true, k => (true, ↑k + 1)
    | .redo, true, k + 1 => (true, ↑k)
    | _, _, _ => (false, 0)

instance (n : Nat) (a : Action) (b : Bool) : Decidable (Correct n a b) := by
  unfold Correct
  infer_instance

def run (a : Action) : Nat → Int → Bool × Int
  | 0, s => (true, s)
  | k + 1, s =>
    let (blocked, next) := guardHistory s a true
    if blocked then run a k next else (false, next)

def inputs (counts : List Nat) : List (Nat × Action × Bool) :=
  counts.flatMap fun n => [Action.undo, .redo, .other].flatMap fun a =>
    [(n, a, false), (n, a, true)]

def badSteps := (inputs (List.range 5)).filter fun (n, a, b) => decide (¬ Correct n a b)
#eval badSteps
#guard badSteps.isEmpty
#guard run .undo 4 0 == (true, 4) && run .redo 4 (run .undo 4 0).2 == (true, 0)
#guard run .redo 5 (run .undo 4 0).2 == (false, 0)

theorem step_exact (n : Nat) (a : Action) (b : Bool) : Correct n a b := by
  cases a <;> cases b <;> cases n <;> simp [Correct, guardHistory] <;> omega

theorem paired (n : Nat) :
    let undo := run .undo n 0
    let redo := run .redo n undo.2
    undo = (true, (n : Int)) ∧ redo = (true, 0) ∧ guardHistory redo.2 .redo true = (false, 0) := by
  have up (s : Int) : run .undo n s = (true, s + n) := by
    induction n generalizing s with
    | zero => simp [run]
    | succ n ih => simp [run, guardHistory, ih] <;> omega
  have down : run .redo n n = (true, 0) := by
    clear up
    induction n with
    | zero => rfl
    | succ n ih =>
      have h : (0 : Int) < ↑n + 1 := by omega
      have cancel : (n : Int) + 1 + -1 = n := by omega
      simp [run, guardHistory, h, cancel, ih]
  simp [up, down, guardHistory]

def vectors := inputs [0, 1, 2, 2^53 - 2, 2^53 - 1]

def generated : List (Nat × Action × Bool) :=
  (List.range 1000).map fun i =>
    (WorkspaceBudget.draw 53 (2 * i), [Action.undo, .redo, .other][i % 3]!, i % 2 == 0)

def printVectors (xs : List (Nat × Action × Bool)) : IO Unit := do
  for (n, a, b) in xs do
    let (blocked, next) := guardHistory n a b
    IO.println s!"VECTOR {n} {repr a} {b} {blocked} {next}"

#eval do
  IO.println s!"VECTORS {vectors.length} hand-picked, {generated.length} generated"
  printVectors vectors

end MentionHistory
