-- Copyright (c) 2026 Michael Denyer
-- SPDX-License-Identifier: GPL-3.0-only
/-!
Source read at 3f069295a1a8b186b5e30b3f5d2dde70f2d59f1a plus local changes.
PUT /api/workspace, server/app.ts:103-117,132-137 and server/storage/workspaceSize.ts:4-29.
server/storage/portableCanvas.ts:179-201 also uses fitsWorkspace on the projected canonical JSON.
The model checks the byte limits only. It assumes well-formed uncompressed UTF-8 JSON,
an accurate or absent Content-Length and disjoint output fields measured as serialized.
Each body, output count and parser limit fits a JavaScript safe integer (0 through 2^53-1).

## Approximations

- over `Request` server/app.ts:103-117: natural byte counts also allow synthetic sizes beyond the safe integer range and requests with more output bytes than body bytes.
- under `outputBytes` server/storage/workspaceSize.ts:6-25: input is a list of byte lengths between braces after outputOf and the kind and type checks. The proof does not verify field selection, JSON encoding or storage reads.
- exact `extended` server/app.ts:103-109: for uncompressed requests the larger parser requires a revision header and either a stored workspace or an import ticket. The existing flag represents this disjunction. A new workspace has zero stored output bytes. A missing Content-Length fails the JavaScript comparison.
- exact `workspaceLimit` server/storage/workspaceSize.ts:4: 16 MiB in bytes.
- exact `fitsWorkspace` server/storage/workspaceSize.ts:27-29: signed subtraction and both inclusive comparisons are exact on safe integer counts.
- exact `outputLimit` server/app.ts:103-117: the larger of the default allowance and stored output bytes.
- under `parserLimit` server/app.ts:103-117: excludes compressed bodies, incorrect transport headers, parser errors and sums beyond 2^53-1.
- under `parser_exact` server/app.ts:103-117: assumes stored output size leaves 16 MiB below the largest safe integer.
- under `accepts` server/app.ts:132-137: checks size alone, excluding malformed input, revision conflicts and write failures.
- under `put_exact` server/app.ts:132-137: output bytes must fit inside the body, as for JSON.stringify. Noncanonical encodings with a shorter wire representation are excluded.
-/
namespace WorkspaceBudget

structure Request where
  versioned : Bool
  knownLength : Bool
  bytes : Nat
  outputs : Nat
  stored : Nat
  existing : Bool
deriving Repr, DecidableEq

/-- server/storage/workspaceSize.ts:4 -/
def workspaceLimit : Nat := 16 * 1024 ^ 2

/-- A nonempty projection has two braces. server/storage/workspaceSize.ts:6-25 -/
def outputBytes : List Nat → Nat
  | [] => 0
  | n :: ns => (if n = 0 then 0 else (n + 2) - 1) + outputBytes ns

/-- server/storage/workspaceSize.ts:27-29 -/
def fitsWorkspace (bytes outputs limit : Nat) : Bool :=
  decide ((bytes : Int) - outputs ≤ (workspaceLimit : Int) ∧ outputs ≤ limit)

/-- server/app.ts:103-117 -/
def outputLimit (r : Request) : Nat := max workspaceLimit r.stored

/-- A missing Content-Length fails the JavaScript comparison. server/app.ts:103-117 -/
def extended (r : Request) : Bool :=
  if !r.versioned then false
  else if r.knownLength && r.bytes ≤ workspaceLimit then false
  else r.existing

/-- server/app.ts:110-117 -/
def parserLimit (r : Request) : Nat :=
  if extended r then workspaceLimit + outputLimit r else workspaceLimit

/-- Both parser and route must allow the size. server/app.ts:132-137 -/
def accepts (r : Request) : Bool :=
  if r.bytes > parserLimit r then false
  else if extended r then fitsWorkspace r.bytes r.outputs (outputLimit r)
  else true

def Allowed (r : Request) : Prop :=
  if r.versioned && r.existing then
    r.bytes - r.outputs ≤ 16777216 ∧ (r.outputs ≤ 16777216 ∨ r.outputs ≤ r.stored)
  else r.bytes ≤ 16777216

instance (r : Request) : Decidable (Allowed r) := by
  unfold Allowed
  split <;> infer_instance

def edgeSizes : List Nat := [0, 1, 16777215, 16777216, 16777217, 16777218]

def bounded : List Request :=
  [false, true].flatMap fun v =>
    [false, true].flatMap fun k =>
      [false, true].flatMap fun existsAlready =>
        edgeSizes.flatMap fun s =>
          (edgeSizes ++ [16777219]).flatMap fun o =>
            edgeSizes.map fun e => ⟨v, k, e + o, o, s, existsAlready⟩

def expectedCap (r : Request) : Nat :=
  if r.versioned ∧ r.existing ∧ (r.knownLength = false ∨ 16777216 < r.bytes)
    then 16777216 + max 16777216 r.stored else 16777216

def badInputs : List Request :=
  bounded.filter fun r => accepts r != decide (Allowed r) || parserLimit r != expectedCap r

#eval badInputs.take 1
#guard badInputs.isEmpty
#guard bounded.any fun r => r.versioned && r.knownLength && r.stored == 0 &&
  r.bytes == 33554432 && r.outputs == 16777216 && accepts r
#guard bounded.any fun r => r.versioned && !r.knownLength && r.stored == 16777217 &&
  r.bytes == 33554433 && r.outputs == 16777217 && accepts r
#guard bounded.any fun r => r.versioned && r.bytes < parserLimit r &&
  r.bytes - r.outputs == 16777217 && r.outputs == 1 && !accepts r
#guard bounded.any fun r => r.versioned && r.bytes < parserLimit r &&
  r.outputs == 16777217 && r.stored == 0 && !accepts r

#guard outputBytes [0, 15, 0, 22] == 39

theorem output_exact (fields : List Nat) :
    outputBytes fields = fields.sum + (fields.filter (· != 0)).length := by
  induction fields with
  | nil => rfl
  | cons n ns ih =>
    by_cases h : n = 0 <;> simp [outputBytes, ih, h] <;> omega

theorem fits_exact (bytes outputs limit : Nat) :
    fitsWorkspace bytes outputs limit = true ↔ bytes ≤ 16777216 + outputs ∧ outputs ≤ limit := by
  unfold fitsWorkspace
  rw [decide_eq_true_iff]
  unfold workspaceLimit
  omega

theorem parser_exact (r : Request) (hs : r.stored ≤ 2^53 - 1 - 16777216) :
    parserLimit r = expectedCap r ∧ parserLimit r ≤ 2^53 - 1 := by
  cases v : r.versioned <;> cases k : r.knownLength <;> cases e : r.existing <;>
    by_cases b : r.bytes ≤ 16777216 <;>
    simp [parserLimit, expectedCap, extended, outputLimit, workspaceLimit, v, k, e, b] <;> omega

private theorem parser_exact.witness : ∃ r : Request, r.stored ≤ 2^53 - 1 - 16777216 :=
  ⟨⟨true, false, 33554433, 16777217, 16777217, true⟩, by decide⟩

theorem put_exact (r : Request) (h : r.outputs ≤ r.bytes) :
    accepts r = true ↔ Allowed r := by
  cases v : r.versioned <;> cases k : r.knownLength <;> cases e : r.existing <;>
    by_cases b : r.bytes ≤ 16777216 <;>
    simp [accepts, parserLimit, extended, outputLimit, workspaceLimit, Allowed, fits_exact,
      v, k, e, b] <;> omega

private theorem put_exact.witness : ∃ r : Request, r.outputs ≤ r.bytes :=
  ⟨⟨true, true, 33554432, 16777216, 0, true⟩, by decide⟩

def vectors : List Request :=
  [⟨true, true, 16777217, 1024, 0, false⟩, ⟨false, true, 16777216, 0, 0, true⟩,
   ⟨false, true, 16777217, 1024, 0, true⟩,
   ⟨true, true, 16777215, 0, 0, true⟩, ⟨true, true, 16777216, 0, 0, true⟩,
   ⟨true, true, 16777217, 0, 0, true⟩, ⟨true, false, 16777216, 0, 0, true⟩,
   ⟨true, true, 33554432, 16777216, 0, true⟩, ⟨true, true, 33554433, 16777216, 0, true⟩,
   ⟨true, false, 16778241, 16777217, 16777215, true⟩, ⟨true, true, 16778241, 1024, 16777216, true⟩,
   ⟨true, true, 33554433, 16777217, 16777217, true⟩, ⟨true, false, 33554434, 16777218, 16777217, true⟩]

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

def generated : List Request :=
  (List.range 1000).map fun i =>
    ⟨i % 2 == 0, i % 4 < 2, draw 53 (6 * i), draw 53 (6 * i + 2), draw 53 (6 * i + 4), i % 8 < 4⟩

def printVectors (inputs : List Request) : IO Unit := do
  for r in inputs do
    let fits := fitsWorkspace r.bytes r.outputs (outputLimit r)
    let fragment := 15 + r.outputs % 4096 -- bytes in "resultText":"..." with ASCII payload
    let sample := outputBytes [0, fragment, fragment]
    IO.println s!"VECTOR {r.versioned} {r.knownLength} {r.bytes} {r.outputs} {r.stored} {r.existing} {outputLimit r} {parserLimit r} {fits} {accepts r} {sample}"

#eval do
  IO.println s!"VECTORS {vectors.length} hand-picked, {generated.length} generated"
  printVectors vectors

end WorkspaceBudget
