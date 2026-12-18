-- Copyright (c) 2026 Michael Denyer
-- SPDX-License-Identifier: GPL-3.0-only
/-!
Source read at uncommitted initial workspace. server/upscale.ts:18-44.
`tiles` runs independently along width and height, starting at x = 0.
Assume each prediction doubles both axes. This checks the slice coordinates
and concatenation order along one axis, not the model's predictions.

## Approximations

- exact `Tile` server/upscale.ts:23: four integer coordinates in input and output pixels.
- exact `tiles` server/upscale.ts:18-25: the list records successive yields, including both clipped margins. Signed Int preserves x - 12, which can be negative. All intermediates are exact binary64 integers below 2^53 in magnitude.
- exact `axis_covered` server/upscale.ts:27-33: a positive image of at most 4194304 pixels has each axis in 1..4194304.
- exact `axis_covered` server/upscale.ts:19: x starts at zero and can overshoot by at most 127 on exit. The proof also handles intermediate x values between successive strides.
-/
namespace TileCrop

/-- server/upscale.ts:23 -/
structure Tile where
  start : Int
  size : Int
  crop : Int
  output : Int
deriving Repr, DecidableEq

/-- Remaining yields of the generator at server/upscale.ts:18-25. -/
def tiles (length x : Int) : List Tile :=
  if x < length then
    let width := min 128 (length - x)
    let left := max 0 (x - 12)
    let right := min length (x + width + 12)
    ⟨left, right - left, 2 * (x - left), 2 * width⟩ :: tiles length (x + 128)
  else []
termination_by (length + 1 - x).toNat
decreasing_by omega

/-- The input slice retains all available padding up to 12 pixels per side.
The crop starts at 2x in image coordinates and ends where the next begins. -/
def Fits (length x : Int) (t : Tile) : Prop :=
  x < length ∧ t.start = max 0 (x - 12) ∧ t.start + t.size = min length (x + 140) ∧
  0 ≤ t.start ∧ 0 < t.size ∧ t.start + t.size ≤ length ∧
  0 ≤ t.crop ∧ 0 < t.output ∧ t.crop + t.output ≤ 2 * t.size ∧
  2 * t.start + t.crop = 2 * x ∧ 2 * x + t.output = 2 * min length (x + 128)

instance (length x : Int) (t : Tile) : Decidable (Fits length x t) := by
  unfold Fits
  infer_instance

def covers (length x : Int) : List Tile → Bool
  | [] => decide (length ≤ x)
  | t :: ts => decide (Fits length x t) && covers length (x + 128) ts

def badLengths : List Nat :=
  (List.range 513).map (· + 1) |>.filter fun n => !(covers n 0 (tiles n 0))

#eval badLengths
#guard badLengths.isEmpty
#guard tiles 269 0 == [⟨0, 140, 0, 256⟩, ⟨116, 152, 24, 256⟩, ⟨244, 25, 24, 26⟩]
#guard tiles 129 0 == [⟨0, 129, 0, 256⟩, ⟨116, 13, 24, 2⟩]

theorem axis_covered (length x : Int) (h : 0 < length ∧ length ≤ 4194304)
    (hx : 0 ≤ x ∧ x ≤ length + 127) : covers length x (tiles length x) = true := by
  rw [tiles]
  split
  · simp only [covers, Bool.and_eq_true, decide_eq_true_eq]
    constructor
    · simp only [Fits, true_and]
      omega
    · exact axis_covered length (x + 128) h (by omega)
  · simp only [covers, decide_eq_true_eq]
    omega
termination_by (length + 1 - x).toNat
decreasing_by omega

private theorem axis_covered.witness :
    ∃ length x : Int, (0 < length ∧ length ≤ 4194304) ∧ (0 ≤ x ∧ x ≤ length + 127) :=
  ⟨269, 0, by decide⟩

def vectors : List Nat := [1, 11, 12, 13, 127, 128, 129, 139, 140, 141, 255, 256, 257, 267, 268, 269]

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

def generated : List Nat :=
  (List.range 256).map fun i => draw 22 (2 * i) + 1

def printVectors (inputs : List Nat) : IO Unit := do
  for n in inputs do
    let fields := (tiles n 0).map fun t => s!"{t.start},{t.size},{t.crop},{t.output}"
    IO.println s!"VECTOR {n} {String.intercalate " " fields}"

#eval do
  IO.println s!"VECTORS {vectors.length} hand-picked, {generated.length} generated"
  printVectors vectors

end TileCrop
