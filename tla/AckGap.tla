---- MODULE AckGap ----
(* Source read at a4ce2b476964926f773bad827c32ba7b156fae83 plus local changes.
   Record acceptance, then release the
   current request after the matching run is visible, including terminal
   states. Either receipt or a committed feed can trigger the handoff.
   Assume eventual execution of this cleanup when it remains eligible.
   src/runs/useQueue.ts:19-88,89-125,135-173,188-217
     submit, reload/sync, refresh, release, busy and stop. ack is
     request.accepted, Handoff is the effect on [runs, submitting], owner is
     submissions.current.has(canvas), view.submitting is the corresponding
     React state. feed is the last setRuns value, view.run its visible state.
   src/runs/useExecution.ts:72-145,197-205 ask, confirm and execute
   src/app/App.tsx:202-228,792-811,1357-1366 Stop, Run all and approval
   server/runtime/routes.ts:23-55 submit, HTTP 202, GET runs and events
   server/storage/runs.ts:134-165,247-254 previous, create, notify and recent

   One browser event loop and one mounted canvas, runtime mode, no prior
   runs, no other tabs. Start at acceptance of one approved run with a fresh
   key. The submitting render has committed. No Stop click has occurred.
   A user can request Stop if the button is present and its handler can find
   the request or the visible active run. A request with a key can remember
   Stop while waiting. Dispatch and cancel outcomes are outside this check.

   Each promise continuation runs to its next await. reload calls sync,
   which starts an async GET or sets again when reading, so there is no
   barrier before finally. A matching feed can arrive via SSE before 202
   arrives, or after 202. First restricts these orders in boundary runs.
   Render commits pending updates separately and may batch both callbacks.
   No partial React commits. Only this key is in the feed. Repeated identical
   snapshots have no effect. A stale GET began before acceptance, so
   the accepted snapshot at refresh start does not include this ID. After
   its empty response the next GET will see the pending run. The quick
   case has a first matching feed that is already terminal. The expired
   case represents 25 newer runs by one fresh empty response after
   completion. The server includes every pending run in every fresh GET.

   A second review uses the same valid inputs and available provider.
   review records whether the user opened it before or after a final view.
   Confirm can enter submit with no further busy check if the ref is free.
   We observe admission at this guard, without issuing a second server job.
   Successful delivery only. Weak fairness for completion, responses and
   rendering, none for user choices. No timeouts, drops, retries, crashes,
   restarts, persistence failures, or additional writers of the same run.
   Only committed server state is read. No clock or DB contention model. *)

CONSTANT First
VARIABLES running, stale, ack, owner, feed, view, review
queue == <<ack, owner, feed, stale>>
ui == <<view, review>>
vars == <<running, queue, ui>>

States == {"absent", "pending", "complete"}
Snapshot == [submitting |-> owner, run |-> feed]
Active == view.run = "pending"
Busy == view.submitting \/ Active
CanConfirm == review # "idle" /\ ~owner

Init ==
  /\ running = TRUE /\ ack = FALSE /\ owner = TRUE
  /\ stale = (First = "stale")
  /\ feed = "absent" /\ view = Snapshot /\ review = "idle"

Receipt ==
  /\ ~ack /\ (First # "feed" \/ feed # "absent")
  /\ ack' = TRUE
  /\ UNCHANGED owner
  /\ UNCHANGED <<running, feed, stale, ui>>

StaleRead ==
  /\ stale /\ ack
  /\ stale' = FALSE
  /\ owner' = owner
  /\ UNCHANGED <<running, ack, feed, ui>>

FirstFeed ==
  /\ ~stale /\ First \notin {"quick", "expired"}
  /\ feed = "absent" /\ (First # "post" \/ ack)
  /\ feed' = "pending"
  /\ UNCHANGED <<running, ack, owner, stale, ui>>

Render ==
  /\ view # Snapshot /\ view' = Snapshot
  /\ UNCHANGED <<running, queue, review>>

Handoff ==
  /\ ack /\ owner /\ view.run # "absent"
  /\ owner' = FALSE
  /\ UNCHANGED <<running, ack, feed, stale, ui>>

AskAgain ==
  /\ review = "idle" /\ ~Busy
  /\ review' = IF view.run = "complete" THEN "after" ELSE "early"
  /\ UNCHANGED <<running, queue, view>>

Finish ==
  /\ running /\ ack /\ (feed = "pending" \/ First \in {"quick", "expired"})
  /\ running' = FALSE
  /\ UNCHANGED <<queue, ui>>

FinalFeed ==
  /\ ~running /\ (feed = "pending" \/ (First = "quick" /\ feed = "absent"))
  /\ feed' = "complete"
  /\ UNCHANGED <<running, ack, owner, stale, ui>>

Expired ==
  /\ First = "expired" /\ ~running /\ owner
  /\ owner' = FALSE
  /\ UNCHANGED <<running, ack, feed, stale, ui>>

Done == (feed = "complete" \/ (First = "expired" /\ ~running)) /\ view = Snapshot /\ UNCHANGED vars
Next == \/ Receipt \/ FirstFeed \/ Render \/ Handoff \/ AskAgain
        \/ Finish \/ FinalFeed \/ StaleRead \/ Expired \/ Done
Spec == /\ Init /\ [][Next]_vars
        /\ WF_vars(Receipt) /\ WF_vars(FirstFeed) /\ WF_vars(Render)
        /\ WF_vars(StaleRead) /\ WF_vars(Expired)
        /\ WF_vars(Finish) /\ WF_vars(FinalFeed) /\ WF_vars(Handoff)

TypeOK == /\ stale \in BOOLEAN /\ running \in BOOLEAN /\ ack \in BOOLEAN /\ owner \in BOOLEAN
          /\ feed \in States /\ review \in {"idle", "early", "after"}
          /\ view \in [submitting : BOOLEAN, run : States]
StopShown == running => Busy
StopTarget == running => owner \/ Active
SecondBlocked == running => ~CanConfirm
Released == <>(~running /\ ~Busy /\ ~owner)

ReceiptAhead == ack /\ feed = "absent"
FeedAhead == ~ack /\ Active
ReadyAgain == ~running /\ view.run = "complete" /\ review = "after" /\ CanConfirm
StaleIgnored == First = "stale" /\ ~stale /\ feed = "absent" /\ owner
ExpiredReleased == First = "expired" /\ ~running /\ ~owner /\ ~Busy
====
