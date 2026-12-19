---- MODULE DirectAbort ----
(* Source read at a4ce2b476964926f773bad827c32ba7b156fae83 with working-tree cancellation changes.
   server/index.ts:10 and server/app.ts:262-289,336-345
   createApp installs a one-shot response close handler that aborts the
   same signal that dispatch passes to execute for POST /api/job.
   server/jobs.ts:113-118,137-165,174-188,203-217
   execute waits on one reference preparation, then calls images.edit,
   responses.create or subscription.generate. Shared state is signal.aborted.
   The close handler records when it ran separately so a missing abort is visible.

   One validated, authorized request, already reserved with no prior job or
   busy worker. One valid reference under the size limit. An API key is set
   in direct mode. Subscription uses plain references and valid effort.
   Initial state starts at the actual pending file read. The sole settlement
   fails if 1 is in FailAt. Success includes toFile for edit. Within this
   single Node process a close callback cannot interrupt the synchronous
   continuation between the final await and SDK entry. Close can run while
   the read is pending, after that continuation, or never. A close after
   SDK entry does not undo it. Dispatch here means calling that SDK method.
   Weak fairness assumes the reference promise settles and its continuation
   runs. No fairness on client disconnect. No provider, transport, job
   persistence, restart, billing or response behavior after SDK entry. *)
CONSTANTS Mode, AllowClose, FailAt
VARIABLES stage, closePhase, aborted
listener == <<closePhase, aborted>>
vars == <<stage, listener>>

Init ==
    /\ stage = "reading"
    /\ closePhase = "listening"
    /\ aborted = FALSE

Close ==
    /\ AllowClose = 1
    /\ closePhase = "listening"
    /\ closePhase' = IF stage = "reading" THEN "early" ELSE "late"
    /\ aborted' = TRUE
    /\ UNCHANGED stage

Resolve ==
    /\ stage = "reading"
    /\ 1 \notin FailAt
    /\ stage' = IF aborted THEN "cancelled" ELSE "dispatched"
    /\ UNCHANGED listener

Reject ==
    /\ stage = "reading"
    /\ 1 \in FailAt
    /\ stage' = "failed"
    /\ UNCHANGED listener

Done == stage # "reading" /\ UNCHANGED vars
Next == Close \/ Resolve \/ Reject \/ Done
Spec == /\ Init /\ [][Next]_vars
        /\ WF_vars(Resolve) /\ WF_vars(Reject)

TypeOK ==
    /\ Mode \in {"edit", "analyze", "subscription"}
    /\ AllowClose \in {0,1} /\ FailAt \subseteq {1}
    /\ stage \in {"reading", "cancelled", "dispatched", "failed"}
    /\ closePhase \in {"listening", "early", "late"}
    /\ aborted \in BOOLEAN

NoDispatchAfterAbort == closePhase = "early" => stage # "dispatched"
DispatchWhenOpen == (1 \notin FailAt /\ closePhase # "early")
                    => stage \in {"reading", "dispatched"}
NoDispatchOnError == 1 \in FailAt => stage \in {"reading", "failed"}
ReadReturns == stage = "reading" ~> stage # "reading"

AbortedPending == stage = "reading" /\ closePhase = "early" /\ aborted
LateClose == stage = "dispatched" /\ closePhase = "late" /\ aborted
ReadErrorAfterClose == stage = "failed" /\ closePhase = "early"
SubscriptionCancelled == Mode = "subscription" /\ stage = "cancelled" /\ closePhase = "early"
OpenEdit == Mode = "edit" /\ stage = "dispatched" /\ closePhase = "listening"
OpenAnalyze == Mode = "analyze" /\ stage = "dispatched" /\ closePhase = "listening"
OpenSubscription == Mode = "subscription" /\ stage = "dispatched" /\ closePhase = "listening"
====
