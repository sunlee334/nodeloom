---- MODULE CanvasRun ----
(*
  Source read at 34a2b1fd0333845244963451374cf1a61b361544 plus local changes.
  shared/graph/engine.ts blob
  528a5c8c93b976cede08dd0b81715e63b1b62de4. Lines 376-487 cover interruptible,
  run, running, signal, hooks.job, hooks.choose and the guarded result patches.

  One JS module, one execution lock (canvas ID in the browser, run/step ID on the server). Attempts are numbered in call order and have
  separate AbortSignals. Synchronous phases and patch hooks neither reenter nor
  throw. Checking running and inserting the ID are one turn. A continuation
  checks the signal, applies the result and starts its next hook or executes
  finally in one turn. A reply can settle before that continuation runs.
  Stop may win the race while a hook is still pending. Its original promise
  can then settle at any time, including during another run.

  The fixed sequence 1..Items contains job nodes and choice waits at ChoiceAt.
  One result patch per successful hook abstracts a batch, history or selection.
  Zero items means an empty plan rejected by order. FailAt permits a rejection
  or invalid reply at any listed step. We omit graph construction, synchronous
  nodes, stale flags, UI phases, network effects, billing and asset storage.
  Only a runnable continuation must eventually run. Progress without Stop
  additionally assumes external promises settle, including user choices.
*)
EXTENDS Naturals, Sequences

CONSTANTS Attempts, Items, ChoiceAt, FailAt, AllowStop
Calls == 1..Attempts
Kinds == {"job", "choice"}
Awaiting == {"ready", "error", "interrupted"}
Active == Awaiting \cup {"wait"}
Terminal == {"success", "failed", "aborted", "busy"}

VARIABLES running, pc, sent, patched, frozen, orphan
effects == <<sent, patched>>
vars == <<running, pc, effects, frozen, orphan>>

Init ==
  /\ running = 0
  /\ pc = [i \in Calls |-> "new"]
  /\ sent = [i \in Calls |-> <<>>]
  /\ patched = [i \in Calls |-> 0]
  /\ frozen = [i \in Calls |-> <<>>]
  /\ orphan = [i \in Calls |-> "none"]

Stopped(i) == frozen[i] # <<>>
Log(i) == <<sent[i], patched[i]>>
At(i) == Len(sent[i])
WaitingFor(i, kind) == pc[i] = "wait" /\ sent[i][At(i)] = kind

Dispatch(i, k) ==
  /\ sent' = [sent EXCEPT ![i] = Append(@, IF k \in ChoiceAt THEN "choice" ELSE "job")]
  /\ pc' = [pc EXCEPT ![i] = "wait"]
  /\ running' = i

\* 336-366. The initial signal and duplicate-run checks precede acquisition.
Start(i) ==
  /\ pc[i] = "new"
  /\ \A j \in Calls : j < i => pc[j] # "new"
  /\ IF Stopped(i) \/ running # 0 \/ Items = 0
     THEN /\ pc' = [pc EXCEPT ![i] = IF Stopped(i) THEN "aborted"
                                     ELSE IF running # 0 THEN "busy" ELSE "failed"]
          /\ UNCHANGED <<running, sent>>
     ELSE Dispatch(i, 1)
  /\ UNCHANGED <<patched, frozen, orphan>>

\* 319-329. A fulfilled or rejected hook wins the race. The await in run
\* has not yet resumed, so another microtask can still abort this signal.
Settle(i, outcome) ==
  /\ pc[i] = "wait"
  /\ outcome = "ready" \/ At(i) \in FailAt
  /\ pc' = [pc EXCEPT ![i] = outcome]
  /\ UNCHANGED <<running, effects, frozen, orphan>>

\* If cancellation wins, nothing waits for the losing promise.
Stop(i) ==
  /\ AllowStop = 1
  /\ pc[i] \in Active \cup {"new"}
  /\ ~Stopped(i)
  /\ frozen' = [frozen EXCEPT ![i] = Log(i)]
  /\ IF pc[i] = "wait"
     THEN /\ pc' = [pc EXCEPT ![i] = "interrupted"]
          /\ orphan' = [orphan EXCEPT ![i] = "pending"]
     ELSE UNCHANGED <<pc, orphan>>
  /\ UNCHANGED <<running, effects>>

LateReply(i) ==
  /\ orphan[i] = "pending"
  /\ orphan' = [orphan EXCEPT ![i] = IF running # 0 /\ running # i
                                     THEN "duringRestart" ELSE "returned"]
  /\ UNCHANGED <<running, pc, effects, frozen>>

\* 410-422. Only an admitted call executes running.delete in finally.
Finish(i, result) ==
  /\ running' = 0
  /\ pc' = [pc EXCEPT ![i] = result]
  /\ UNCHANGED sent

\* 351-409. A settled result must still pass the signal checks before
\* any patch, selection or downstream dispatch.
Resume(i) ==
  /\ pc[i] \in Awaiting
  /\ IF pc[i] = "interrupted" \/ Stopped(i)
     THEN /\ Finish(i, "aborted")
          /\ UNCHANGED patched
     ELSE IF pc[i] = "error"
     THEN /\ Finish(i, "failed")
          /\ UNCHANGED patched
     ELSE /\ patched' = [patched EXCEPT ![i] = @ + 1]
          /\ IF At(i) = Items
             THEN Finish(i, "success")
             ELSE Dispatch(i, At(i) + 1)
  /\ UNCHANGED <<frozen, orphan>>

Done == (\A i \in Calls : pc[i] \in Terminal) /\ UNCHANGED vars

Next ==
  \/ \E i \in Calls : Start(i) \/ Stop(i) \/ Resume(i) \/ LateReply(i)
  \/ \E i \in Calls, result \in {"ready", "error"} : Settle(i, result)
  \/ Done

Spec == /\ Init /\ [][Next]_vars
        /\ \A i \in Calls : WF_vars(Resume(i))

TypeOK ==
  /\ running \in 0..Attempts
  /\ pc \in [Calls -> Active \cup Terminal \cup {"new"}]
  /\ orphan \in [Calls -> {"none", "pending", "returned", "duringRestart"}]
  /\ patched \in [Calls -> 0..Items]
  /\ \A i \in Calls :
       /\ sent[i] \in Seq(Kinds) /\ At(i) <= Items
       /\ frozen[i] = <<>> \/ frozen[i] \in Seq(Kinds) \X (0..Items)

\* Membership of the running set must match the sole live frame, even on error.
Exclusive == \A i \in Calls : (running = i) = (pc[i] \in Active)

NoAfterStop == \A i \in Calls : Stopped(i) => Log(i) = frozen[i]

InOrder ==
  \A i \in Calls :
    /\ \A k \in 1..At(i) : (sent[i][k] = "choice") = (k \in ChoiceAt)
    /\ pc[i] \in Active => At(i) = patched[i] + 1
    /\ pc[i] = "success" => patched[i] = Items /\ At(i) = Items
    /\ pc[i] = "busy" => At(i) = 0

StopReturns == \A i \in Calls :
  (Stopped(i) /\ pc[i] \in Active) ~> (pc[i] = "aborted" /\ running # i)

ErrorReturns == \A i \in Calls, k \in 1..Items :
  (pc[i] = "error" /\ At(i) = k) ~>
    (/\ pc[i] = "failed" \/ (Stopped(i) /\ pc[i] = "aborted")
     /\ At(i) = k /\ patched[i] = k - 1)

RunReturns == \A i \in Calls :
  WF_vars(Settle(i, "ready")) =>
    ((pc[i] \in Active) ~>
      (/\ pc[i] \in Terminal /\ running # i
       /\ FailAt = {} /\ ~Stopped(i) => pc[i] = "success"))

EmptyPlan == pc[1] = "failed" /\ At(1) = 0
AlreadyStopped == pc[1] = "aborted" /\ At(1) = 0
OverlapRejected == pc[2] = "busy" /\ running = 1
WaitingChoice == WaitingFor(1, "choice")
Downstream == WaitingFor(1, "job") /\ patched[1] = 2
StopDuringJob == pc[1] = "interrupted" /\ sent[1][At(1)] = "job"
StopDuringChoice == pc[1] = "interrupted" /\ sent[1][At(1)] = "choice"
StopAfterJob == Stopped(1) /\ pc[1] = "ready" /\ sent[1][At(1)] = "job"
StopAfterChoice == Stopped(1) /\ pc[1] = "ready" /\ sent[1][At(1)] = "choice"
LateDuringRestart == pc[1] = "aborted" /\ orphan[1] = "duringRestart" /\ running = 2
RestartAfterFailure == pc[1] = "failed" /\ running = 2
RestartAfterSuccess == pc[1] = "success" /\ running = 2
====
