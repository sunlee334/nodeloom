-- Copyright (c) 2026 Michael Denyer
-- SPDX-License-Identifier: GPL-3.0-only
/-!
Source read at 20bbed57d24f5d724208985d8ac62ca03b6452a5 plus the local campaign changes.
The editor calls `placeAxis` (src/campaign/placement.ts:1-3) separately for x and y
before drawing a loaded image in `compose` (src/campaign/compose.ts:25-30).
The proof starts after the size clamp. It assumes finite image dimensions and
whole slider percentages. It covers the destination rectangle before masking.

## Approximations

- exact `placeAxis` src/campaign/placement.ts:2: span fits the frame, so Nat subtraction never truncates. The difference times the slider value is a nonnegative integer at most 191900, exact in JavaScript binary64.
- exact `placeAxis` src/campaign/placement.ts:2: Nat division gives Math.floor of the binary64 quotient. Integral quotients are exact. Nonintegral quotients differ from an integer by at least 0.01 and the spacing below 1920 is at most 2^-42.
- over `placeAxis_valid` src/campaign/compose.ts:25-27: the span is rounded and clamped to 1 through the axis length. The proof allows every such span for each integer frame from 1 through 1920, including frames outside the editor's 1080, 1350 and 1920 pixel presets.
- exact `placeAxis_valid` src/campaign/compose.ts:28-29: the x and y sliders provide integers from 0 through 100.
-/
namespace ProductPlacement

/-- Offset in pixels, src/campaign/placement.ts:1-3. -/
def placeAxis (frame span percent : Nat) : Nat :=
  ((frame - span) * percent) / 100

def Placed (frame span percent offset : Nat) : Prop :=
  offset + span ≤ frame ∧
  100 * offset ≤ (frame - span) * percent ∧
  (frame - span) * percent < 100 * (offset + 1) ∧
  (percent = 0 → offset = 0) ∧
  (percent = 100 → offset + span = frame)

instance (frame span percent offset : Nat) : Decidable (Placed frame span percent offset) := by
  unfold Placed
  infer_instance

/-- At 1920 pixels the search visits every possible distance left after fitting the product. -/
def spans := (List.range 1920).map (· + 1)
def percentages := List.range 101

def badPlacement : Option (Nat × Nat) :=
  spans.findSome? fun span =>
    percentages.findSome? fun percent =>
      if Placed 1920 span percent (placeAxis 1920 span percent) then none else some (span, percent)

#eval badPlacement
#guard badPlacement.isNone
#guard spans.contains 1 && spans.contains 1920 && percentages.contains 0 && percentages.contains 100
#guard placeAxis 1920 1 100 == 1919 && placeAxis 1920 1920 100 == 0
#guard placeAxis 1080 231 50 == 424

theorem placeAxis_valid (frame span percent : Nat)
    (hs : 1 ≤ span ∧ span ≤ frame ∧ frame ≤ 1920) (hp : percent ≤ 100) :
    Placed frame span percent (placeAxis frame span percent) := by
  have bound := Nat.mul_le_mul_left (frame - span) hp
  unfold Placed placeAxis
  refine ⟨by omega, by omega, by omega, ?_, ?_⟩
  · intro h
    simp [h]
  · intro h
    subst percent
    omega

private theorem placeAxis_valid.witness :
    ∃ frame span percent : Nat, (1 ≤ span ∧ span ≤ frame ∧ frame ≤ 1920) ∧ percent ≤ 100 := by
  exact ⟨1080, 231, 50, by decide⟩

def vectors : List (Nat × Nat × Nat) :=
  [(1, 1, 0), (1, 1, 100), (1080, 1080, 50), (1080, 231, 0),
   (1080, 231, 50), (1080, 231, 100), (1080, 980, 1), (1080, 981, 1),
   (1350, 1349, 99), (1350, 1349, 100), (1350, 1, 1), (1350, 100, 99),
   (1920, 1, 0), (1920, 1, 99), (1920, 1, 100), (1920, 1920, 100)]

/-- Return output `i` of SplitMix64 from seed 0, so every build draws the same inputs. -/
def splitMix (i : Nat) : UInt64 :=
  let z := (i.toUInt64 + 1) * 0x9E3779B97F4A7C15
  let z := (z ^^^ (z >>> 30)) * 0xBF58476D1CE4E5B9
  let z := (z ^^^ (z >>> 27)) * 0x94D049BB133111EB
  z ^^^ (z >>> 31)

/-- Return a number below `2 ^ bits` from outputs `i` and `i + 1`: a bit length from 0 to `bits`, then a value
of that length, so that small, middle and full-width values all occur. One draw in eight takes the largest value
of its length, so each width's top value, such as 65535 for `u16`, occurs too. -/
def draw (bits i : Nat) : Nat :=
  let a := (splitMix i).toNat
  let length := a % (bits + 1)
  if a / (bits + 1) % 8 = 0 then 2 ^ length - 1 else (splitMix (i + 1)).toNat % 2 ^ length

def generated : List (Nat × Nat × Nat) :=
  (List.range 256).map fun i =>
    let frame := draw 11 (6 * i) % 1920 + 1
    (frame, draw 11 (6 * i + 2) % frame + 1, draw 7 (6 * i + 4) % 101)

def printVectors (inputs : List (Nat × Nat × Nat)) : IO Unit := do
  for (frame, span, percent) in inputs do
    IO.println s!"VECTOR {frame} {span} {percent} {placeAxis frame span percent}"

#eval do
  IO.println s!"VECTORS {vectors.length} hand-picked, {generated.length} generated"
  printVectors vectors

end ProductPlacement
