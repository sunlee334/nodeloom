---- MODULE BatchRetry ----
(*
  Source read at 2748e290cc2837cbd4973f91b1f5c9b86893cba7 plus local changes.
  shared/graph/engine.ts SHA-256
  5565f4f41443309f9e41c09c7e979fb9274fdfe8fbfd2a4e0ec50b95a95f9f2c.
  Lines 251-334, 362-393 and 410-506. inputPlan, prepare, estimate and run share
  the ordered jobs, signature, partial.outputs and last complete batch.

  One admitted run at a time, one node with known All inputs. The caller
  may rerun with the same signature, force fresh jobs or switch between
  two ordered job signatures. Each output group records its signature,
  input position and producing attempt. A successful request returns Width
  images and costs one unit at the quoted rate. We check the width offered
  to a downstream All consumer, omitting that consumer's cache and charges.
  A cached call has zero jobs. No samples or manually modified checkpoints.

  One JS turn starts a call or resumes a hook, patches synchronously and
  sends the next job. A rejection, invalid reply or Stop during any listed
  job ends the call without accepting that reply. CanvasRun checks the
  underlying abort race. Here unobserved late replies have no effect.
  Calls use the last patched data. History, graph changes during a call,
  persistence, network delivery and actual provider billing are outside
  the model. Progress assumes a waiting hook settles or is interrupted
  and the JS continuation runs. A caller need never start another run.
*)
EXTENDS Naturals, Sequences

CONSTANTS Items, Width, Attempts, Modes, FailAt, StopAt
VARIABLES pc, attempt, signature, mode, batch, partial, before, outputs, sent, quote
store == <<batch, partial>>
frame == <<attempt, signature, mode, before, quote>>
vars == <<pc, store, frame, outputs, sent>>

Init ==
  /\ pc = "idle" /\ attempt = 0 /\ signature = 1 /\ mode = "same"
  /\ batch = <<>> /\ partial = <<>> /\ before = store
  /\ outputs = <<>> /\ sent = <<>>
  /\ quote = [cost |-> 0, images |-> 0, downstream |-> 0]

Matches(groups, key) == groups # <<>> /\ Head(groups)[1] = key

\* The graph copies used by estimate and run start with the same inputs.
Start(choice) ==
  /\ pc # "waiting" /\ attempt < Attempts
  /\ attempt' = attempt + 1 /\ mode' = choice
  /\ signature' = IF choice = "edit" THEN 3 - signature ELSE signature
  /\ before' = store
  /\ LET resume == IF choice # "force" /\ Matches(partial, signature') THEN partial ELSE <<>>
         cached == choice # "force" /\ resume = <<>> /\ Matches(batch, signature')
         jobs == IF cached THEN 0 ELSE Items - Len(resume)
     IN /\ outputs' = resume
        /\ quote' = [cost |-> jobs, images |-> jobs * Width,
                     downstream |-> Len(resume) * Width + jobs * Width]
        /\ IF jobs = 0
           THEN /\ pc' = "done" /\ sent' = <<>>
           ELSE /\ pc' = "waiting" /\ sent' = <<Len(resume) + 1>>
  /\ UNCHANGED store

Current == sent[Len(sent)]
Success ==
  /\ pc = "waiting"
  /\ outputs' = Append(outputs, <<signature, Current, attempt>>)
  /\ IF Current < Items
     THEN /\ partial' = outputs'
          /\ sent' = Append(sent, Current + 1)
          /\ UNCHANGED <<batch, pc>>
     ELSE /\ pc' = "done" /\ batch' = outputs' /\ partial' = <<>>
          /\ UNCHANGED sent
  /\ UNCHANGED frame

Interrupt(reason) ==
  /\ pc = "waiting"
  /\ Current \in (IF reason = "failed" THEN FailAt ELSE StopAt)
  /\ pc' = reason
  /\ UNCHANGED <<store, frame, outputs, sent>>

Idle == pc # "waiting" /\ UNCHANGED vars
Next == \/ \E choice \in Modes : Start(choice)
        \/ Success
        \/ \E reason \in {"failed", "stopped"} : Interrupt(reason)
        \/ Idle
Spec == Init /\ [][Next]_vars /\ WF_vars(Success)

Groups == Seq((1..2) \X (1..Items) \X (1..Attempts))
TypeOK ==
  /\ pc \in {"idle", "waiting", "done", "failed", "stopped"}
  /\ attempt \in 0..Attempts /\ signature \in 1..2 /\ mode \in Modes
  /\ batch \in Groups /\ partial \in Groups /\ outputs \in Groups
  /\ before \in Groups \X Groups /\ sent \in Seq(1..Items)
  /\ quote \in [cost : Nat, images : Nat, downstream : Nat]

\* Derive the expected effects from the entry snapshot and observable sends.
Prefix ==
  IF mode = "force" THEN <<>>
  ELSE IF Matches(before[2], signature) THEN before[2]
  ELSE IF Matches(before[1], signature) THEN before[1]
  ELSE <<>>

OnlyMissing ==
  /\ sent = [i \in 1..Len(sent) |-> Len(Prefix) + i]
  /\ pc = "done" => Len(Prefix) + Len(sent) = Items

Accepted == IF pc \in {"waiting", "failed", "stopped"} THEN Len(sent) - 1 ELSE Len(sent)
Result == Prefix \o [i \in 1..Accepted |-> <<signature, sent[i], attempt>>]
SavedResults ==
  IF pc = "done" /\ Len(sent) > 0
  THEN batch = Result /\ partial = <<>>
  ELSE batch = before[1] /\ partial = (IF Accepted > 0 THEN Result ELSE before[2])

QuotedWork ==
  /\ quote.cost = (IF attempt = 0 THEN 0 ELSE Items - Len(Prefix))
  /\ quote.images = quote.cost * Width
  /\ Len(sent) <= quote.cost
  /\ pc = "done" => /\ Len(sent) = quote.cost
                     /\ Len(sent) > 0 => quote.downstream = Len(batch) * Width

Returns == \A n \in 1..Attempts :
  (attempt = n /\ pc = "waiting") ~> (attempt = n /\ pc \in {"done", "failed", "stopped"})

CacheHit == pc = "done" /\ batch # <<>> /\ sent = <<>>
FailedPrefix == pc = "failed" /\ Len(partial) = 1
StoppedPrefix == pc = "stopped" /\ Len(partial) = 1
Resumed == pc = "done" /\ sent = <<2>> /\ Len(batch) = 2
Forced == mode = "force" /\ partial # <<>> /\ sent = <<1>>
Changed == mode = "edit" /\ partial # <<>> /\ sent = <<1>>
NewerThanBatch == pc = "done" /\ before[1] # <<>> /\ sent = <<2>>
====
