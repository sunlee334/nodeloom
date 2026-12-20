---- MODULE WorkspaceSave ----
(* Source read at 3f069295a1a8b186b5e30b3f5d2dde70f2d59f1a plus local changes.
   src/app/workspace.ts:50-131, useWorkspace, change, flush and the save timer.
   CanvasCommit covers the separate file import that waits for this drain.
   SaveConflict checks rejected revisions separately. One live tab, initially saved. Each persistent
   change has a distinct immutable identity. latest counts only those edits.
   0 means no dirty object or the initial acknowledged document.
   JS runs synchronously to each await. sending is the flush program counter.
   pending tracks real PUTs independently of the guard. ack tracks successful
   replies. Writes finish before promises settle and no other tab writes.
   The 180 ms timer coalesces edits. Its order relative to replies is free.
   Failure schedules no retry. A pending timer may still fire. Manual covers
   explicit flush and beforeunload if the tab survives. Timer callbacks and
   promise settlement eventually run when continuously enabled. User actions
   are optional. No page destruction, transport replay or server recovery. *)
EXTENDS Naturals, Sequences
CONSTANTS Edits, FailAt
VARIABLES latest, dirty, timer, save, sending, pending, ack
writer == <<sending, pending>>
vars == <<latest, dirty, timer, save, writer, ack>>

Init == /\ latest = 0 /\ dirty = 0 /\ ack = 0
        /\ timer = FALSE /\ save = "saved"
        /\ sending = FALSE /\ pending = <<>>

Change ==
  /\ latest < Edits
  /\ latest' = latest + 1
  /\ dirty' = latest'
  /\ timer' = TRUE
  /\ save' = "saving"
  /\ UNCHANGED <<writer, ack>>

Put(v, source) == [snapshot |-> v, via |-> source]
Flush(source) ==
  /\ IF sending \/ dirty = 0
     THEN UNCHANGED writer
     ELSE /\ sending' = TRUE
          /\ pending' = Append(pending, Put(dirty, source))
  /\ UNCHANGED <<latest, dirty, save, ack>>

Timer == timer /\ timer' = FALSE /\ Flush("timer")
Manual == dirty # 0 /\ UNCHANGED timer /\ Flush("manual")

\* Success resumes the loop and starts any next PUT in the same JS turn.
Success ==
  /\ pending # <<>>
  /\ ack' = Head(pending).snapshot
  /\ dirty' = IF Head(pending).snapshot = dirty THEN 0 ELSE dirty
  /\ sending' = (dirty' # 0)
  /\ pending' = IF sending' THEN Append(Tail(pending), Put(dirty', "loop")) ELSE Tail(pending)
  /\ save' = IF sending' THEN save ELSE "saved"
  /\ UNCHANGED <<latest, timer>>

Failure ==
  /\ pending # <<>>
  /\ Head(pending).snapshot \in FailAt
  /\ pending' = Tail(pending)
  /\ sending' = FALSE
  /\ save' = "failed"
  /\ UNCHANGED <<latest, timer, dirty, ack>>

Idle == ~sending /\ ~timer /\ UNCHANGED vars
Next == Change \/ Timer \/ Manual \/ Success \/ Failure \/ Idle
Spec == Init /\ [][Next]_vars /\ WF_vars(Timer) /\ WF_vars(Success \/ Failure)

TypeOK == /\ latest \in 0..Edits /\ ack \in 0..latest /\ dirty \in 0..latest
          /\ timer \in BOOLEAN /\ sending \in BOOLEAN
          /\ save \in {"saving", "saved", "failed"}
          /\ pending \in Seq([snapshot : (ack+1)..latest, via : {"timer","manual","loop"}])
SingleFlight == Len(pending) = (IF sending THEN 1 ELSE 0)
KeepLatest == dirty = (IF latest = ack THEN 0 ELSE latest)
SavedIsCurrent == (save = "saved") = (ack = latest)
Settles == (sending \/ save = "saving") ~> (~sending /\ save \in {"saved", "failed"})

NewerEdit == pending # <<>> /\ latest > Head(pending).snapshot
FollowUp == ack > 0 /\ pending # <<>> /\ Head(pending) = Put(latest, "loop")
RetryReady == save = "failed" /\ ~sending /\ ~timer /\ dirty = latest
ManualRetry == latest > 1 /\ save = "failed" /\ ~timer /\ pending = <<Put(latest, "manual")>>
====
