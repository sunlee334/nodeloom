import Model.WorkspaceBudget

/-!
Source read at c7aa5520bc940185943239193f177ffa1f55746d plus working-tree changes.
server/reels/frames.ts:1-7 and server/reels/media.ts:204-227. Each clip starts at
the sum of preceding durations. Check the requested 30 fps boundaries before
encoding. FFmpeg decoding, padding, concatenation and timestamps are outside
this model.

## Approximations

- exact `frameAt` server/reels/frames.ts:1-3: for integer milliseconds up to 90000 the numerator fits in 2700500. Binary64 division by 1000 gives exact integers or values at least 0.01 from an integer before rounding. Flooring agrees with Nat division.
- exact `framesForClip` server/reels/frames.ts:5-7: the sum and frame counts fit exactly in binary64. The next boundary is at least 15 frames ahead, so Nat subtraction never truncates.
- exact `nearest_frame` server/reels/plans.ts:106-113: the elapsed sum is nonnegative and at most 90000 ms.
- exact `clip_step` shared/reels.ts:58-63: valid clips last at least 500 integer milliseconds. The total limit covers every prefix.
- over `clip_step` server/reels/media.ts:204-214: Nat also includes positive prefixes below 500 ms. Only zero and prefixes of at least 500 ms occur when rendering.
-/
namespace ReelFrames

/-- server/reels/frames.ts:1-3. -/
def frameAt (ms : Nat) : Nat := (ms * 30 + 500) / 1000

/-- server/reels/frames.ts:5-7. -/
def framesForClip (beforeMs durationMs : Nat) : Nat :=
  frameAt (beforeMs + durationMs) - frameAt beforeMs

def Nearest (ms : Nat) : Prop :=
  1000 * frameAt ms ≤ 30 * ms + 500 ∧ 30 * ms < 1000 * frameAt ms + 500

def Aligned (start duration : Nat) : Prop :=
  frameAt start + framesForClip start duration = frameAt (start + duration) ∧
  15 ≤ framesForClip start duration ∧ frameAt (start + duration) ≤ 2700

instance (ms : Nat) : Decidable (Nearest ms) := by unfold Nearest; infer_instance
instance (s d : Nat) : Decidable (Aligned s d) := by unfold Aligned; infer_instance

/-- Every boundary up to one past the limit, plus every pair of rounding
residues (30 fps repeats each 100 ms) near the first and last possible cuts. -/
def badBoundary := (List.range 90002).find? fun ms => !decide (Nearest ms)
def bounded : List (Nat × Nat) :=
  let offsets := List.range 101
  (0 :: offsets.map (500 + ·) ++ offsets.map (89400 + ·)).flatMap fun s =>
    offsets.filterMap fun i => if s + 500 + i ≤ 90000 then some (s, 500 + i) else none
def badClip := bounded.find? fun (s, d) => !decide (Aligned s d)

#eval (badBoundary, badClip)
#guard badBoundary.isNone && badClip.isNone
#guard bounded.contains (0, 550) && bounded.contains (516, 501) && bounded.contains (89500, 500)

theorem nearest_frame (ms : Nat) (h : ms ≤ 90000) : Nearest ms := by
  revert h
  unfold Nearest frameAt
  omega

private theorem nearest_frame.witness : ∃ ms : Nat, ms ≤ 90000 :=
  ⟨550, by decide⟩

theorem clip_step (s d : Nat) (minClip : 500 ≤ d) (fits : s + d ≤ 90000) : Aligned s d := by
  unfold Aligned framesForClip frameAt
  omega

private theorem clip_step.witness : ∃ s d : Nat, 500 ≤ d ∧ s + d ≤ 90000 :=
  ⟨89500, 500, by decide⟩

def vectors : List (Nat × Nat) :=
  [(0, 500), (0, 501), (0, 516), (0, 517), (0, 549), (0, 550), (0, 551),
   (516, 501), (517, 516), (549, 501), (550, 550), (3507, 501),
   (0, 89999), (0, 90000), (89499, 501), (89500, 500)]

def generated : List (Nat × Nat) :=
  (List.range 1000).map fun i =>
    let start := if i % 4 == 0 then 0 else 500 + WorkspaceBudget.draw 53 (4 * i) % 89001
    (start, 500 + WorkspaceBudget.draw 53 (4 * i + 2) % (89501 - start))

def printVectors (inputs : List (Nat × Nat)) : IO Unit := do
  for (s, d) in inputs do
    IO.println s!"VECTOR {s} {d} {frameAt s} {frameAt (s + d)} {framesForClip s d}"

#eval do
  IO.println s!"VECTORS {vectors.length} hand-picked, {generated.length} generated"
  printVectors vectors

end ReelFrames
