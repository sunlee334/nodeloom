import Model.WorkspaceBudget

/-!
Source read at a4ce2b476964926f773bad827c32ba7b156fae83 plus local version changes.
POST /api/versions in server/app.ts:57-58,101-117,250-260 uses the workspace
budget from server/storage/workspaceSize.ts:4-29. Counts are UTF-8 bytes of
canonical JSON, including the validated version envelope. Stored output is
zero when no workspace exists. Byte counts and sums fit 53 safe integer bits.

## Approximations

- over `Request` server/app.ts:101-117: natural byte counts also allow synthetic sizes outside the safe integer range.
- exact `versionMetadataLimit` server/app.ts:58: the extended parser reserves 8 KiB for metadata.
- exact `outputLimit` server/app.ts:107: the workspace allowance is at least 16 MiB, even without stored results.
- under `extended` server/app.ts:104: uncompressed requests have an accurate or absent Content-Length. A missing length uses the larger parser.
- under `parserLimit` server/app.ts:108-117: excludes parser errors and additions beyond the safe integer range.
- under `fits` server/app.ts:254-256: assumes the measured envelope fits the body. Field selection, JSON serialization and stored reads are external.
- under `accepts` server/app.ts:250-260: checks size only, excluding schema validation and database errors.
- under `parser_exact` server/app.ts:109: stored output leaves room to add the input and envelope limits within 2^53-1.
- under `post_exact` server/app.ts:254-256: the envelope occupies at most 8192 bytes and is disjoint from output fields inside the body. Noncanonical encodings are excluded.
-/
namespace VersionBudget
open WorkspaceBudget (workspaceLimit fitsWorkspace fits_exact draw)

/-- Body includes the envelope (version fields and the canvas key). server/app.ts:101-117,250-256 -/
structure Request where
  knownLength : Bool
  body : Nat
  metadata : Nat
  outputs : Nat
  stored : Nat
deriving Repr, DecidableEq

/-- server/app.ts:58 -/
def versionMetadataLimit : Nat := 8 * 1024

/-- server/app.ts:107 -/
def outputLimit (r : Request) := max workspaceLimit r.stored

/-- server/app.ts:104 -/
def extended (r : Request) : Bool := !(r.knownLength && r.body ≤ workspaceLimit)

/-- server/app.ts:108-117 -/
def parserLimit (r : Request) : Nat :=
  if extended r then workspaceLimit + outputLimit r + versionMetadataLimit else workspaceLimit

/-- server/app.ts:254-256 -/
def fits (r : Request) := fitsWorkspace (r.body - r.metadata) r.outputs (outputLimit r)

/-- server/app.ts:101-117,250-260 -/
def accepts (r : Request) : Bool :=
  if r.body > parserLimit r then false
  else if extended r then fits r else true

def Allowed (r : Request) : Prop :=
  r.body - r.metadata - r.outputs ≤ 16777216 ∧ (r.outputs ≤ 16777216 ∨ r.outputs ≤ r.stored)

instance (r : Request) : Decidable (Allowed r) := by unfold Allowed; infer_instance

def expectedCap (r : Request) : Nat :=
  if r.knownLength ∧ r.body ≤ 16777216 then 16777216 else 16785408 + max 16777216 r.stored

def bounded : List Request :=
  [false, true].flatMap fun known =>
    [0, 40, 8191, 8192].flatMap fun m =>
      WorkspaceBudget.edgeSizes.flatMap fun s =>
        WorkspaceBudget.edgeSizes.flatMap fun o =>
          WorkspaceBudget.edgeSizes.map fun i => ⟨known, i + o + m, m, o, s⟩

def badInputs := bounded.filter fun r =>
  accepts r != decide (Allowed r) || parserLimit r != expectedCap r

#eval badInputs.take 1
#guard badInputs.isEmpty
#guard bounded.any fun r => r.body == parserLimit r && r.metadata == 8192 && accepts r
#guard bounded.any fun r => r.body == parserLimit r + 1 && !accepts r
#guard bounded.any fun r => r.outputs == 16777217 && r.stored == 0 && r.body < parserLimit r && !accepts r
#guard bounded.any fun r => r.outputs == 16777217 && r.stored == 16777217 && !r.knownLength && accepts r

theorem parser_exact (r : Request) (hs : r.stored ≤ 2^53 - 1 - 16785408) :
    parserLimit r = expectedCap r ∧ parserLimit r ≤ 2^53 - 1 := by
  cases h : r.knownLength <;> by_cases b : r.body ≤ 16777216 <;>
    simp [parserLimit, expectedCap, extended, outputLimit, workspaceLimit, versionMetadataLimit, h, b] <;>
    omega

private theorem parser_exact.witness : ∃ r : Request, r.stored ≤ 2^53 - 1 - 16785408 :=
  ⟨⟨true, 33554472, 40, 16777216, 0⟩, by decide⟩

theorem post_exact (r : Request) (hm : r.metadata ≤ 8192) (hb : r.metadata + r.outputs ≤ r.body) :
    accepts r = true ↔ Allowed r := by
  cases h : r.knownLength <;> by_cases b : r.body ≤ 16777216 <;>
    simp [accepts, fits, fits_exact, parserLimit, extended, outputLimit, workspaceLimit,
      versionMetadataLimit, Allowed, h, b] <;> omega

private theorem post_exact.witness :
    ∃ r : Request, r.metadata ≤ 8192 ∧ r.metadata + r.outputs ≤ r.body :=
  ⟨⟨true, 33554472, 40, 16777216, 0⟩, by decide⟩

def vectors : List Request :=
  [⟨true, 16777215, 40, 0, 0⟩, ⟨true, 16777216, 40, 0, 0⟩,
   ⟨true, 16777217, 40, 0, 0⟩, ⟨false, 16777216, 40, 0, 0⟩,
   ⟨true, 16777256, 40, 0, 0⟩, ⟨true, 16777257, 40, 0, 0⟩,
   ⟨true, 33554472, 40, 16777216, 0⟩, ⟨true, 33554473, 40, 16777217, 0⟩,
   ⟨true, 33562624, 8192, 16777216, 0⟩, ⟨true, 33562625, 8192, 16777216, 0⟩,
   ⟨false, 33562625, 8192, 16777217, 16777217⟩, ⟨false, 33562626, 8192, 16777218, 16777217⟩,
   ⟨true, 2^53 - 1, 8192, 2^53 - 1 - 16785408, 2^53 - 1 - 16785408⟩]

def generated : List Request :=
  (List.range 1000).map fun i =>
    ⟨i % 2 == 0, draw 53 (8 * i), draw 14 (8 * i + 2), draw 53 (8 * i + 4), draw 53 (8 * i + 6)⟩

def printVectors (inputs : List Request) : IO Unit := do
  for r in inputs do
    IO.println s!"VECTOR {r.knownLength} {r.body} {r.metadata} {r.outputs} {r.stored} {outputLimit r} {parserLimit r} {fits r} {accepts r}"

#eval do
  IO.println s!"VECTORS {vectors.length} hand-picked, {generated.length} generated"
  printVectors vectors

end VersionBudget
