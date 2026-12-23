---- MODULE SaveConflict ----
(* Source read at 79d34f23b52788839783c7948618f02dcaefb838 plus local changes.
   src/http.ts:4-37 request, ApiError and src/api.ts:174-190 save.
   src/app/workspace.ts:42-131 downloadDraft and useWorkspace.
   src/app/App.tsx:692-696,768-780,915-922 manual save and downloadDraft(latest.current).
   Ordinary autosaves. CanvasCommit covers file imports. One live tab before reload. Only persistent edits with distinct immutable
   identities. edits counts user changes and seen records the edit number
   when the catch received a 409, independently of the blocked ref.
   Invalid models both 400 and 413. rejected records the rejected
   snapshot until the next edit or reply, independently of the decision
   to retry. An obsolete rejection starts the next PUT in the same turn.
   pending is the single PUT snapshot, 0 when idle. A JS callback runs to
   its next await. Timer callbacks and PUT settlements eventually run.
   Manual includes a shortcut, an explicit flush and beforeunload if the tab
   survives. A 503 represents a transient failure. The reply is an input,
   not a server model. No clock bound, transport replay, feed merge, actual
   file writes, tab destruction or database assumptions. *)
EXTENDS Naturals
CONSTANTS Edits, ConflictAt, FailAt, InvalidAt
VARIABLES edits, seen, rejected, latest, dirty, timer, pending, blocked, notice
draft == <<edits, latest, dirty>>
vars == <<draft, seen, rejected, timer, pending, blocked, notice>>

Init == /\ edits = 0 /\ seen = 0 /\ rejected = 0 /\ latest = 0 /\ dirty = 0
        /\ timer = FALSE /\ pending = 0 /\ blocked = "none" /\ notice = "saved"

Edit ==
  /\ edits < Edits
  /\ edits' = edits + 1
  /\ latest' = edits'
  /\ dirty' = latest'
  /\ rejected' = 0
  /\ IF blocked = "conflict" THEN UNCHANGED <<timer, notice, blocked>>
     ELSE /\ timer' = TRUE /\ notice' = "saving" /\ blocked' = "none"
  /\ UNCHANGED <<pending, seen>>

Flush ==
  /\ pending' = IF blocked # "none" \/ pending # 0 THEN pending ELSE dirty
  /\ UNCHANGED <<draft, seen, rejected, blocked, notice>>
Timer == timer /\ timer' = FALSE /\ Flush
Manual == dirty # 0 /\ UNCHANGED timer /\ Flush

Success ==
  /\ pending # 0
  /\ dirty' = IF pending = dirty THEN 0 ELSE dirty
  /\ pending' = dirty'
  /\ rejected' = 0
  /\ notice' = IF pending' = 0 THEN "saved" ELSE notice
  /\ UNCHANGED <<edits, seen, latest, timer, blocked>>

Reject(status) ==
  /\ pending # 0
  /\ pending \in (IF status = 409 THEN ConflictAt ELSE FailAt)
  /\ seen' = IF status = 409 THEN edits ELSE seen
  /\ blocked' = IF status = 409 THEN "conflict" ELSE "none"
  /\ notice' = IF blocked' = "conflict" THEN "conflict" ELSE "failed"
  /\ rejected' = 0
  /\ pending' = 0
  /\ UNCHANGED <<draft, timer>>

Invalid ==
  /\ pending # 0 /\ pending \in InvalidAt
  /\ rejected' = pending
  /\ IF dirty # pending
     THEN /\ pending' = dirty /\ UNCHANGED <<blocked, notice>>
     ELSE /\ pending' = 0 /\ blocked' = "invalid" /\ notice' = "invalid"
  /\ UNCHANGED <<draft, seen, timer>>

Idle == pending = 0 /\ ~timer /\ UNCHANGED vars
Next == Edit \/ Timer \/ Manual \/ Success \/ Reject(409) \/ Reject(503) \/ Invalid \/ Idle
Spec == Init /\ [][Next]_vars /\ WF_vars(Timer)
             /\ WF_vars(Success \/ Reject(409) \/ Reject(503) \/ Invalid)

TypeOK == /\ edits \in 0..Edits /\ seen \in 0..edits /\ latest \in 0..edits
          /\ dirty \in 0..edits /\ pending \in 0..edits
          /\ blocked \in {"none", "conflict", "invalid"} /\ rejected \in 0..edits /\ timer \in BOOLEAN
          /\ notice \in {"saving", "saved", "failed", "conflict", "invalid"}
NoMoreWrites == seen # 0 => pending = 0
KeepDraft == seen # 0 => notice = "conflict" /\ dirty = edits /\ latest = edits
WaitForEdit == rejected # 0 /\ rejected = edits =>
                pending = 0 /\ dirty = edits /\ notice = "invalid"
SendLatest == rejected # 0 /\ rejected < edits =>
               pending = edits /\ dirty = edits /\ notice = "saving"
Settles == (pending # 0 \/ notice = "saving") ~> (pending = 0 /\ notice # "saving")

TimerLeft == seen # 0 /\ timer
AfterConflict == seen # 0 /\ edits > seen
Retry == notice = "failed" /\ pending # 0
Saved == edits > 0 /\ notice = "saved" /\ dirty = 0
InvalidHeld == rejected # 0 /\ rejected = edits /\ timer
TimerElapsed == pending \in InvalidAt /\ pending < dirty /\ ~timer
NewerSent == rejected # 0 /\ rejected < edits /\ ~timer /\ pending = edits
====
