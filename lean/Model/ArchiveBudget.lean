import Model.WorkspaceBudget

/-!
Source read at 3f069295a1a8b186b5e30b3f5d2dde70f2d59f1a plus local changes.
server/storage/portableCanvas.ts:26-45 limits the next uncompressed entry.
Entries and total bytes count preceding entries. This check does not include
ZIP headers, the archive's on-disk size, or the validity of the entry name.

## Approximations

- under `Entry` server/storage/portableCanvas.ts:33: signed integer inputs include malformed negative counts. Nonintegral, infinite and NaN values are outside the model.
- over `Entry` server/storage/portableCanvas.ts:33: Int also admits values not representable in binary64. Values outside the safe integer range are rejected.
- exact `isSafeInteger` server/storage/portableCanvas.ts:35-40: the binary64 safe integer interval is closed at both ends.
- exact `inArchiveBudget` server/storage/portableCanvas.ts:26-43: the four constants and the comparisons use exact integer values. Nonnegative sums through 2^53 - 1 are exact. Larger sums still exceed 1 GiB after binary64 rounding.
-/
namespace ArchiveBudget

structure Entry where
  entries : Int
  total : Int
  bytes : Int
  manifest : Bool
deriving Repr, DecidableEq

/-- Number.isSafeInteger on integer arguments, server/storage/portableCanvas.ts:35-40. -/
def isSafeInteger (n : Int) : Bool := decide (-(2^53 - 1) ≤ n ∧ n ≤ 2^53 - 1)

/-- server/storage/portableCanvas.ts:26-45. -/
def inArchiveBudget (r : Entry) : Bool :=
  isSafeInteger r.entries &&
  r.entries ≥ 0 &&
  r.entries < 10000 + 1 &&
  isSafeInteger r.total &&
  r.total ≥ 0 &&
  isSafeInteger r.bytes &&
  r.bytes > 0 &&
  r.bytes ≤ (if r.manifest then 64 * 1024^2 else 128 * 1024^2) &&
  r.total + r.bytes ≤ 1024^3

def Allowed (r : Entry) : Prop :=
  0 ≤ r.entries ∧ r.entries + 1 ≤ 10001 ∧
  1 ≤ r.bytes ∧ r.bytes ≤ (if r.manifest then 67108864 else 134217728) ∧
  0 ≤ r.total ∧ r.total ≤ 1073741824 - r.bytes

instance (r : Entry) : Decidable (Allowed r) := by unfold Allowed; infer_instance

def bounded : List Entry :=
  [true, false].flatMap fun manifest =>
    ([-1, 0, 1, 9999, 10000, 10001, 2^53] : List Int).flatMap fun entries =>
      ([-1, 0, 1, 67108863, 67108864, 67108865, 134217727, 134217728, 134217729, 2^53] : List Int).flatMap fun bytes =>
        ([-1, 0, 1, 1073741823 - bytes, 1073741824 - bytes, 1073741825 - bytes, 2^53] : List Int).map fun total =>
          ⟨entries, total, bytes, manifest⟩

def badInputs := bounded.filter fun r => inArchiveBudget r != decide (Allowed r)

#eval badInputs.take 1
#guard badInputs.isEmpty
#guard bounded.any fun r => r.entries == 0 && r.total == 0 && r.manifest && r.bytes == 67108864 && inArchiveBudget r
#guard bounded.any fun r => r.entries == 10000 && r.total == 939524096 && r.bytes == 134217728 && inArchiveBudget r
#guard bounded.any fun r => r.entries == 10001 && r.total == 1073741823 && r.bytes == 1 && !inArchiveBudget r

theorem budget_exact (r : Entry) : inArchiveBudget r = true ↔ Allowed r := by
  cases h : r.manifest <;>
    simp [inArchiveBudget, isSafeInteger, Allowed, h] <;> omega

def vectors : List Entry :=
  [⟨-1, 0, 1, true⟩, ⟨0, 0, 1, true⟩, ⟨9999, 9999, 1, false⟩, ⟨10000, 10000, 1, false⟩,
   ⟨10001, 10001, 1, false⟩, ⟨2^53 - 1, 0, 1, false⟩, ⟨2^53, 0, 1, false⟩,
   ⟨1, -1, 1, false⟩, ⟨20, 1073741822, 1, false⟩, ⟨20, 1073741823, 1, false⟩,
   ⟨20, 1073741824, 1, false⟩, ⟨20, 2^53 - 1, 2, false⟩,
   ⟨0, 0, -1, true⟩, ⟨0, 0, 0, true⟩, ⟨1, 1, 2^53 - 1, false⟩, ⟨1, 1, 2^53, false⟩,
   ⟨0, 0, 67108863, true⟩, ⟨0, 0, 67108864, true⟩, ⟨0, 0, 67108865, true⟩,
   ⟨1, 1, 134217727, false⟩, ⟨1, 1, 134217728, false⟩, ⟨1, 1, 134217729, false⟩,
   ⟨10000, 939524096, 134217728, false⟩, ⟨10000, 939524097, 134217728, false⟩]

def signedDraw (i : Nat) : Int :=
  let n : Int := WorkspaceBudget.draw 53 i
  if WorkspaceBudget.splitMix (i + 2) % 4 == 0 then -n else n

def generated : List Entry :=
  (List.range 1000).map fun i =>
    ⟨signedDraw (9 * i), signedDraw (9 * i + 3), signedDraw (9 * i + 6), i % 2 == 0⟩

def printVectors (inputs : List Entry) : IO Unit := do
  for r in inputs do
    IO.println s!"VECTOR {r.entries} {r.total} {r.bytes} {r.manifest} {inArchiveBudget r}"

#eval do
  IO.println s!"VECTORS {vectors.length} hand-picked, {generated.length} generated"
  printVectors vectors

end ArchiveBudget
