-- Copyright (c) 2026 Michael Denyer
-- SPDX-License-Identifier: GPL-3.0-only
/-!
Source read at c95a60f674f97413bca40c142aded17a47f2e066.
src/character/sheetLayout.ts:1-19 paginates a nonempty list of completed shots.
The target is present. A requested page may outlive a change in the list's length.
The PNG writer uses the visible slice's zero-based index for each cell.

## Approximations

- exact `pageSize` src/character/sheetLayout.ts:1: eight shots per page.
- exact `Layout` src/character/sheetLayout.ts:10: six nonnegative integer fields. The slice ends at the exclusive stop.
- exact `dimensions` src/character/sheetLayout.ts:9-10: ceil uses integer division after adding the divisor minus one. For visible counts 1 through 8 the divisor is 1 through 4. Binary64 quotients are integral or at least 1/4 from an integer, so rounding cannot alter ceil.
- exact `sheetLayout` src/character/sheetLayout.ts:3-10: count divided by eight is exact in binary64. Nonempty pages keep both subtractions nonnegative. Even the unclipped stop is at most 2^32, below 2^53.
- exact `pageForShot` src/character/sheetLayout.ts:13-15: Nat division floors the nonnegative index divided by eight.
- exact `sheetCell` src/character/sheetLayout.ts:17-19: Nat remainder and quotient match positive-divisor remainder and floor in binary64 for an index below eight and a divisor in 1 through 4.
- exact `dimensions_valid` src/character/sheetLayout.ts:8-9: the slice contains 1 through 8 shots, proved by sheetLayout_valid.
- exact `sheetLayout_valid` src/character/sheetLayout.ts:3-5: count is a nonempty JS array length. Requested is a nonnegative integer from an array index or page control, always below 2^32.
- exact `pageForShot_shown` src/character/sheetLayout.ts:13: the target index is less than the array length.
- exact `sheetCell_valid` src/character/sheetLayout.ts:17: page dimensions bound the slice length, hence every index the writer visits fits the grid.
-/
namespace CharacterSheet

/-- src/character/sheetLayout.ts:1 -/
def pageSize : Nat := 8

/-- src/character/sheetLayout.ts:10 -/
structure Layout where
  pages : Nat
  page : Nat
  start : Nat
  stop : Nat
  columns : Nat
  rows : Nat
deriving Repr, DecidableEq

/-- src/character/sheetLayout.ts:9-10 -/
def dimensions (visible : Nat) : Nat × Nat :=
  let columns := if visible ≤ 3 then visible else (visible + 1) / 2
  (columns, (visible + columns - 1) / columns)

/-- src/character/sheetLayout.ts:3-10 -/
def sheetLayout (count requested : Nat) : Layout :=
  let pages := (count + pageSize - 1) / pageSize
  let page := min requested (pages - 1)
  let start := page * pageSize
  let stop := min (start + pageSize) count
  let size := dimensions (stop - start)
  ⟨pages, page, start, stop, size.1, size.2⟩

/-- src/character/sheetLayout.ts:13-15 -/
def pageForShot (index : Nat) : Nat := index / pageSize

/-- src/character/sheetLayout.ts:17-19 -/
def sheetCell (index columns : Nat) : Nat × Nat :=
  (index % columns, index / columns)

def Fits (visible columns rows : Nat) : Prop :=
  1 ≤ columns ∧ columns ≤ 4 ∧ 1 ≤ rows ∧ rows ≤ 2 ∧
  visible ≤ columns * rows ∧ columns * rows ≤ visible + 1 ∧
  (if visible ≤ 3 then rows = 1 ∧ columns = visible else rows = 2)

def Page (count requested : Nat) (l : Layout) : Prop :=
  (l.pages - 1) * 8 < count ∧ count ≤ l.pages * 8 ∧
  l.page < l.pages ∧ l.page = min requested (l.pages - 1) ∧
  l.start = l.page * 8 ∧ l.stop = min ((l.page + 1) * 8) count ∧
  l.start < l.stop ∧ l.stop - l.start ≤ 8 ∧
  Fits (l.stop - l.start) l.columns l.rows

def Shown (count index : Nat) : Prop :=
  let target := pageForShot index
  let l := sheetLayout count target
  l.page = target ∧ l.start ≤ index ∧ index < l.stop

/-- The inverse recovers each index, so two shots cannot occupy the same cell. -/
def Positioned (index columns rows : Nat) : Prop :=
  let cell := sheetCell index columns
  cell.1 < columns ∧ cell.2 < rows ∧ cell.1 + columns * cell.2 = index

instance (count requested : Nat) (l : Layout) : Decidable (Page count requested l) := by
  unfold Page Fits
  infer_instance

instance (count index : Nat) : Decidable (Shown count index) := by
  unfold Shown
  infer_instance

instance (index columns rows : Nat) : Decidable (Positioned index columns rows) := by
  unfold Positioned
  infer_instance

def bounded : List (Nat × Nat × Nat) :=
  (List.range 18).flatMap fun n =>
    (List.range 4).flatMap fun requested =>
      (List.range (n + 1)).map fun index => (n + 1, requested, index)

def badCase := bounded.find? fun (count, requested, index) =>
  let l := sheetLayout count requested
  !(decide (Page count requested l ∧ Shown count index ∧
    Positioned (index % (l.stop - l.start)) l.columns l.rows))

#eval badCase
#guard badCase.isNone
#guard bounded.any fun (n, p, i) =>
  i == 15 && pageForShot i == p && sheetLayout n p == ⟨2, 1, 8, 16, 4, 2⟩
#guard bounded.any fun (n, p, i) =>
  i == 8 && p == 3 && sheetLayout n p == ⟨2, 1, 8, 9, 1, 1⟩

theorem dimensions_valid (visible : Nat) (h : 1 ≤ visible ∧ visible ≤ 8) :
    Fits visible (dimensions visible).1 (dimensions visible).2 := by
  have small : ∀ n : Fin 9, 1 ≤ n.val →
      Fits n.val (dimensions n.val).1 (dimensions n.val).2 := by
    unfold Fits
    decide
  exact small ⟨visible, by omega⟩ h.1

private theorem dimensions_valid.witness : ∃ visible : Nat, 1 ≤ visible ∧ visible ≤ 8 := by
  exact ⟨8, by decide⟩

theorem sheetLayout_valid (count requested : Nat)
    (hc : 0 < count ∧ count < 4294967296) (hp : requested < 4294967296) :
    Page count requested (sheetLayout count requested) := by
  simp only [Page, sheetLayout, pageSize]
  refine ⟨by omega, by omega, by omega, trivial, trivial, by omega, by omega, by omega, ?_⟩
  exact dimensions_valid _ (by omega)

private theorem sheetLayout_valid.witness :
    ∃ count requested : Nat, (0 < count ∧ count < 4294967296) ∧ requested < 4294967296 := by
  exact ⟨9, 3, by decide⟩

theorem pageForShot_shown (count index : Nat) (hc : count < 4294967296) (hi : index < count) :
    Shown count index := by
  simp only [Shown, sheetLayout, pageForShot, pageSize]
  omega

private theorem pageForShot_shown.witness :
    ∃ count index : Nat, count < 4294967296 ∧ index < count := by
  exact ⟨9, 8, by decide⟩

theorem sheetCell_valid (index columns rows : Nat) (hc : 1 ≤ columns ∧ columns ≤ 4)
    (hr : 1 ≤ rows ∧ rows ≤ 2) (hi : index < columns * rows) :
    Positioned index columns rows := by
  obtain ⟨_, _⟩ := hr
  refine ⟨Nat.mod_lt index hc.1, (Nat.div_lt_iff_lt_mul hc.1).mpr ?_, Nat.mod_add_div index columns⟩
  rwa [Nat.mul_comm]

private theorem sheetCell_valid.witness :
    ∃ index columns rows : Nat, (1 ≤ columns ∧ columns ≤ 4) ∧
      (1 ≤ rows ∧ rows ≤ 2) ∧ index < columns * rows := by
  exact ⟨7, 4, 2, by decide⟩

def cases : List (Nat × Nat × Nat) :=
  [(1, 0, 0), (2, 0, 1), (3, 0, 2), (4, 0, 3), (5, 0, 4), (6, 0, 5),
   (7, 0, 6), (8, 0, 7), (8, 1, 7), (9, 0, 7), (9, 1, 8), (9, 2, 8),
   (16, 1, 15), (17, 2, 16), (146, 18, 145), (4294967295, 4294967295, 4294967294)]

def splitMix (i : Nat) : UInt64 :=
  let z := (i.toUInt64 + 1) * 0x9E3779B97F4A7C15
  let z := (z ^^^ (z >>> 30)) * 0xBF58476D1CE4E5B9
  let z := (z ^^^ (z >>> 27)) * 0x94D049BB133111EB
  z ^^^ (z >>> 31)

def draw (bits i : Nat) : Nat :=
  let a := (splitMix i).toNat
  let length := a % (bits + 1)
  if a / (bits + 1) % 8 = 0 then 2 ^ length - 1 else (splitMix (i + 1)).toNat % 2 ^ length

def generated : List (Nat × Nat × Nat) :=
  (List.range 1000).map fun k =>
    let count := max 1 (draw 32 (6 * k))
    (count, draw 32 (6 * k + 2), draw 32 (6 * k + 4) % count)

def printVectors (inputs : List (Nat × Nat × Nat)) : IO Unit := do
  for (count, requested, index) in inputs do
    let l := sheetLayout count requested
    let cell := sheetCell (index % (l.stop - l.start)) l.columns
    IO.println (String.intercalate "," ([count, requested, index, l.pages, l.page, l.start,
      l.stop, l.columns, l.rows, pageForShot index, cell.1, cell.2].map toString))

#eval do
  IO.println s!"VECTORS {cases.length} hand-picked, {generated.length} generated"
  printVectors cases

end CharacterSheet
