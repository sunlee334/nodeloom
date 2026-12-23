import Model.WorkspaceBudget

/-!
Source read at c7aa5520bc940185943239193f177ffa1f55746d plus working-tree changes.
shared/reels.ts:1-6,11,58-69. Check one validRange decision and the quoteMillis
estimate for a validated generation request. The source is a probed media item
lasting 500 to 180000 integer milliseconds. A range can begin between seconds.
No statement about the amount a provider charges or the rendered frame count.

## Approximations

- exact `Mode` shared/reels.ts:1-2: edit represents no mode. Other cases are the three validated mode strings.
- under `Selection` shared/reels.ts:11: integer milliseconds omit fractional, NaN and infinite arguments. Server inputs pass integer parsing.
- over `Selection` shared/reels.ts:11: unbounded signed integers include endpoints outside the binary64 safe integer interval.
- exact `isSafeInteger` shared/reels.ts:59: both endpoints of the binary64 safe integer interval are included.
- exact `validRange` shared/reels.ts:58-63: nonnegative differences after the guards are exact. An overflowing negative difference would still be negative in binary64 and rejected before the remainder check.
- exact `range_exact` shared/reels.ts:5: the source length hypothesis restricts the comparison to the server's supported media lengths.
- exact `quoteMillis` shared/reels.ts:66-69: for accepted generation requests, division is exact because the difference is a multiple of 1000. Multiplying at most 30 by 126 stays exact. The flag paid distinguishes fal from local.
- exact `price_exact` shared/reels.ts:66-69: the quote is for an accepted generation selection only. The caller excludes edits and rejected selections.
-/
namespace ReelLimits

inductive Mode
  | edit | motion | replace | style
deriving Repr, DecidableEq, Inhabited

structure Selection where
  mode : Mode
  startMs : Int
  endMs : Int
  durationMs : Int
deriving Repr

/-- Number.isSafeInteger for integer inputs, shared/reels.ts:59. -/
def isSafeInteger (n : Int) : Bool := decide (-(2^53 - 1) ≤ n ∧ n ≤ 2^53 - 1)

/-- shared/reels.ts:6,58-63. -/
def validRange (r : Selection) : Bool :=
  let length := r.endMs - r.startMs
  isSafeInteger r.startMs && isSafeInteger r.endMs && r.startMs ≥ 0 && r.endMs ≤ r.durationMs &&
    if r.mode = .edit then decide (length ≥ 500 ∧ length ≤ 90000)
    else decide (length ≥ 3000 ∧ length ≤ (if r.mode = .motion then 30000 else 15000) ∧ length % 1000 = 0)

/-- shared/reels.ts:67-69, after generation validation. -/
def quoteMillis (paid : Bool) (r : Selection) : Int :=
  if paid then ((r.endMs - r.startMs) / 1000) * 126 else 0

def Allowed (r : Selection) : Prop :=
  0 ≤ r.startMs ∧ r.endMs ≤ r.durationMs ∧
    if r.mode = .edit then r.startMs + 500 ≤ r.endMs ∧ r.endMs ≤ r.startMs + 90000
    else
      let seconds := (r.endMs - r.startMs) / 1000
      r.endMs = r.startMs + seconds * 1000 ∧ 3 ≤ seconds ∧ seconds ≤ (if r.mode = .motion then 30 else 15)

instance (r : Selection) : Decidable (Allowed r) := by unfold Allowed; dsimp; infer_instance

def Priced (r : Selection) : Prop :=
  quoteMillis false r = 0 ∧
  1000 * quoteMillis true r = 126 * (r.endMs - r.startMs) ∧
  378 ≤ quoteMillis true r ∧ quoteMillis true r ≤ (if r.mode = .motion then 3780 else 1890)

instance (r : Selection) : Decidable (Priced r) := by unfold Priced; infer_instance

def modes : List Mode := [.edit, .motion, .replace, .style]

def bounded : List Selection :=
  modes.flatMap fun mode =>
    ([-1, 0, 1, 150000, 2^53] : List Int).flatMap fun start =>
      ([500, 3000, 15001, 180000] : List Int).flatMap fun duration =>
        ([-1, 0, 499, 500, 501, 2000, 2999, 3000, 3001, 4000, 15000, 15001,
          16000, 30000, 31000, 90000, 90001, 180001, 2^53] : List Int).map fun len =>
            ⟨mode, start, start + len, duration⟩

def badInputs := bounded.filter fun r =>
  validRange r != decide (Allowed r) ||
    (r.mode != .edit && validRange r && !decide (Priced r))

#eval badInputs.take 1
#guard badInputs.isEmpty
#guard bounded.any fun r => r.mode == .edit && r.startMs == 0 && r.endMs == 500 && validRange r
#guard bounded.any fun r => r.mode == .edit && r.endMs == 90000 && validRange r
#guard bounded.any fun r => r.mode == .motion && r.endMs == 180000 && validRange r && quoteMillis true r == 3780
#guard bounded.any fun r => r.mode == .style && r.endMs == 15001 && validRange r && quoteMillis true r == 1890
#guard bounded.any fun r => r.mode == .replace && r.endMs == 3000 && validRange r && quoteMillis true r == 378
#guard bounded.any fun r => r.mode == .motion && r.endMs == 3001 && r.startMs == 0 && !validRange r

theorem range_exact (r : Selection) (source : 500 ≤ r.durationMs ∧ r.durationMs ≤ 180000) :
    validRange r = true ↔ Allowed r := by
  cases h : r.mode <;> simp [validRange, Allowed, isSafeInteger, h] <;> omega

private theorem range_exact.witness : ∃ r : Selection, 500 ≤ r.durationMs ∧ r.durationMs ≤ 180000 :=
  ⟨⟨.edit, 0, 500, 500⟩, by decide⟩

theorem price_exact (r : Selection) (generation : r.mode ≠ .edit) (accepted : validRange r = true) :
    Priced r := by
  cases h : r.mode <;> simp [validRange, Priced, quoteMillis, h] at accepted generation ⊢ <;> omega

private theorem price_exact.witness :
    ∃ r : Selection, r.mode ≠ .edit ∧ validRange r = true :=
  ⟨⟨.motion, 1, 30001, 30001⟩, by decide⟩

def vectors : List Selection :=
  [⟨.edit, -1, 500, 500⟩, ⟨.edit, 0, 499, 500⟩, ⟨.edit, 0, 500, 500⟩,
   ⟨.edit, 0, 501, 500⟩, ⟨.edit, 5, 90005, 180000⟩, ⟨.edit, 5, 90006, 180000⟩,
   ⟨.edit, 500, 0, 500⟩, ⟨.edit, 0, 2^53 - 1, 180000⟩,
   ⟨.edit, 0, 2^53, 180000⟩, ⟨.style, -(2^53), 3000, 3000⟩,
   ⟨.motion, 0, 2000, 3000⟩, ⟨.motion, 0, 3000, 3000⟩, ⟨.motion, 0, 3001, 4000⟩,
   ⟨.motion, 150000, 180000, 180000⟩, ⟨.motion, 0, 31000, 31000⟩,
   ⟨.replace, 1, 15001, 15001⟩, ⟨.replace, 1, 15001, 15000⟩,
   ⟨.replace, 0, 16000, 180000⟩, ⟨.style, 1, 3001, 3001⟩, ⟨.style, 0, 15000, 15000⟩,
   ⟨.style, 0, 16000, 180000⟩]

def signedDraw (i : Nat) : Int :=
  let n : Int := WorkspaceBudget.draw 53 i
  if WorkspaceBudget.splitMix (i+2) % 4 == 0 then -n else n

def generated : List Selection :=
  (List.range 1000).map fun k =>
    let i := 9 * k
    let start := signedDraw i
    let finish := if k % 2 = 0 then signedDraw (i+3)
      else start + 1000 * ((WorkspaceBudget.splitMix (i+3)).toNat % 40 : Nat)
    ⟨modes[(k / 2) % 4]!, start, finish, 500 + ((WorkspaceBudget.splitMix (i+6)).toNat % 179501 : Nat)⟩

def printVectors (inputs : List Selection) : IO Unit := do
  for r in inputs do
    let quote := if r.mode != .edit && validRange r then s!"{quoteMillis true r} {quoteMillis false r}" else "-"
    IO.println s!"VECTOR {repr r.mode} {r.startMs} {r.endMs} {r.durationMs} {validRange r} {quote}"

#eval do
  IO.println s!"VECTORS {vectors.length} hand-picked, {generated.length} generated"
  printVectors vectors

end ReelLimits
