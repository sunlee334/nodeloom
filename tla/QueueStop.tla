---- MODULE QueueStop ----
(* Source read at a4ce2b476964926f773bad827c32ba7b156fae83 plus local changes
   src/runs/useExecution.ts:72-145,197-205 ask, confirm, queue.submit, stop
   src/runs/useQueue.ts:28-88,127-194,205-216 per-canvas submit, refresh, cancelSubmitted
   src/app/App.tsx:792-798 visible Stop while busy

   One JS event loop and one approved request, with no previous active run.
   The plan starts before approval. The save starts at approval and may settle
   immediately. Both settle once, in either order. No click can occur between
   both settlements and their synchronous continuation. A stopped request
   waiting for either response is detached, even if its promises settle later.
   The model follows only that request. A subsequent submit has a fresh object
   and key and cannot change this request's stopped flag.

   FailAt contains 1 for plan error, 2 for save failure, 3 for a count
   mismatch, 4 for a possible first POST transport error (one retry with the
   same key). A feed with this key can arrive before the POST settles. A Stop
   after POST consumes the key and issues cancel as soon as the key is seen
   in the feed or the POST settles. Finish includes success and failure.
   One Stop click. atStop records the number of POSTs at the click (3 before it).
   No other run is visible. Weak fairness for promise settlements and their
   callbacks, none for user actions, feed delivery or network failure.

   No clock, page close, other tab, key collisions, persistence, cancellation
   delivery or server effects. We check attempted cancellation, not whether
   work that already reached the server can be prevented or refunded. *)

EXTENDS Naturals
CONSTANTS AllowStop, FailAt
VARIABLES pc, plan, flushed, attempts, atStop, seen, cancels
responses == <<plan, flushed>>
submission == <<attempts, atStop, seen, cancels>>
vars == <<pc, responses, submission>>
Ready == plan /\ flushed
Valid == 1 \notin FailAt /\ 2 \notin FailAt /\ 3 \notin FailAt
NoStop == 3
Stopped == atStop # NoStop
Finished == pc \in {"done", "refused", "detached"}

Init == /\ pc = "review"
        /\ plan = FALSE /\ flushed = FALSE
        /\ attempts = 0 /\ atStop = NoStop
        /\ seen = FALSE /\ cancels = 0

Approve == /\ pc = "review"
           /\ pc' = "waiting"
           /\ flushed' \in BOOLEAN
           /\ UNCHANGED <<plan, submission>>

ResolvePlan == /\ ~plan
               /\ plan' = TRUE
               /\ UNCHANGED <<pc, flushed, submission>>

ResolveFlush == /\ pc \in {"waiting", "detached"} /\ ~flushed
                /\ flushed' = TRUE
                /\ UNCHANGED <<pc, plan, submission>>

Stop == /\ AllowStop /\ ~Stopped
        /\ ((pc = "waiting" /\ ~Ready) \/ pc = "posting")
        /\ atStop' = attempts
        /\ pc' = IF attempts = 0 THEN "detached" ELSE pc
        /\ cancels' = IF seen THEN 1 ELSE cancels
        /\ UNCHANGED <<responses, attempts, seen>>

Enqueue == /\ pc = "waiting" /\ Ready
           /\ Valid
           /\ pc' = "posting" /\ attempts' = 1
           /\ UNCHANGED <<responses, atStop, seen, cancels>>

Refuse == /\ pc = "waiting" /\ Ready
          /\ ~Valid
          /\ pc' = "refused"
          /\ UNCHANGED <<responses, submission>>

Retry == /\ pc = "posting" /\ attempts = 1 /\ 4 \in FailAt
         /\ ~Stopped /\ attempts' = 2
         /\ UNCHANGED <<pc, responses, atStop, seen, cancels>>

Refresh == /\ pc = "posting" /\ ~seen
           /\ seen' = TRUE
           /\ cancels' = IF Stopped THEN 1 ELSE cancels
           /\ UNCHANGED <<pc, responses, atStop, attempts>>

Finish == /\ pc = "posting"
          /\ pc' = "done"
          /\ cancels' = IF Stopped /\ cancels = 0 THEN cancels + 1 ELSE cancels
          /\ UNCHANGED <<responses, attempts, atStop, seen>>

Done == Finished /\ UNCHANGED vars
Next == \/ Approve \/ ResolvePlan \/ ResolveFlush \/ Stop
        \/ Enqueue \/ Refuse \/ Retry \/ Refresh \/ Finish \/ Done
Spec == /\ Init /\ [][Next]_vars
        /\ WF_vars(ResolvePlan) /\ WF_vars(ResolveFlush)
        /\ WF_vars(Enqueue) /\ WF_vars(Refuse) /\ WF_vars(Finish)

TypeOK == /\ pc \in {"review", "waiting", "posting", "refused", "done", "detached"}
          /\ plan \in BOOLEAN /\ flushed \in BOOLEAN /\ seen \in BOOLEAN
          /\ attempts \in 0..2 /\ cancels \in 0..2
          /\ atStop \in 0..NoStop
WaitForBoth == attempts > 0 => Ready
NoEnqueueOnError == attempts > 0 => FailAt \cap {1,2,3} = {}
NoEnqueueAfterStop == Stopped => attempts = atStop
CancelExactlyOnce == cancels = IF Stopped /\ attempts > 0 /\ (seen \/ pc = "done") THEN 1 ELSE 0
Settles == pc = "waiting" ~> Finished
Accepted == (pc = "waiting" /\ ~AllowStop /\ FailAt = {}) ~> (attempts > 0)

WaitingForPlan == pc = "waiting" /\ ~plan /\ flushed
WaitingForFlush == pc = "waiting" /\ plan /\ ~flushed
StoppedDuringPlan == atStop = 0 /\ ~plan /\ flushed
StoppedDuringFlush == atStop = 0 /\ plan /\ ~flushed
StoppedBeforeAck == pc = "posting" /\ cancels = 1
Refused == pc = "refused"
Submitted == pc = "posting"
Retried == attempts = 2
====
