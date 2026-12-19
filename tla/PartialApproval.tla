---- MODULE PartialApproval ----
(* Source read at bbb0971b849869d7acc1f48441c8b1b89e333927 plus local changes.
   server/runtime/plans.ts:63-116 planner.prepare, approved, plans, source and force.
   shared/runtime.ts:36-68 inputsKey excludes partial. A complete result changes it.
   server/runtime/routes.ts:23-33 installRuntime checks previous before approved.
   server/storage/runs.ts:83-135,153-178 previous, create, save, executions and latest_execution.
   server/runtime/scheduler.ts:36-109,112-150 execute, pump, workers, patch and dispatch.
   shared/graph/engine.ts:377-387,416-448,466-528 prepare, estimate, run and partial.outputs.
   tests/api/queue-recovery.test.ts:76-125 All approval, duplicate and resume.

   Model delivered requests on one Node event loop. Each tab has its own valid,
   unexpired plan and run key. Plan captures a current source before the first
   complete result. A POST can arrive in any order. Only an accepted pair can
   repeat. Synchronous approval through create cannot interleave with another
   handler or save. Assume one SQLite writer and successful commits. No crash,
   transport, timeouts, edits, other nodes, cancellation or queue retry here.

   One All analysis node with a fixed job signature, nonempty inputs and no
   cached result. Each reply is identified by its producing tab and position
   in the sequence. Zero denotes earlier work. A prefix keeps inputsKey
   unchanged. Only the newest admitted run can update the document. Another
   plan may already be queued before a partial is saved. Freshness is checked
   at admission, never retroactively. The scheduler may pick any queued run
   for the single external slot. A successful continuation saves and sends the
   next job in one turn. FailAt permits a definitive error at those positions.
   Assume runnable callbacks run and requests settle. User actions need not occur. *)
EXTENDS Naturals, Sequences

CONSTANTS Tabs, Items, Prior, Force, FailAt, Replays
Keys == 1..Tabs
Accepted == {"queued", "busy", "failed", "done"}
VARIABLES partial, result, owner, pc, source, quote, atPost, replies, sent, outputs
document == <<partial, result>>
plans == <<source, quote>>
requests == <<atPost, replies>>
vars == <<document, owner, pc, plans, requests, sent, outputs>>
All(value) == [t \in Keys |-> value]
Snapshot == [prefix |-> partial, complete |-> result # <<>>]

Init ==
  /\ partial = [i \in 1..Prior |-> 0] /\ result = <<>> /\ owner = 0
  /\ pc = All("new") /\ source = All(<<>>) /\ quote = All(0)
  /\ atPost = All(Snapshot) /\ replies = All(<<>>)
  /\ sent = All(<<>>) /\ outputs = All(<<>>)

Plan(t) ==
  /\ pc[t] = "new" /\ result = <<>>
  /\ source' = [source EXCEPT ![t] = partial]
  /\ quote' = [quote EXCEPT ![t] = IF t \in Force THEN Items ELSE Items - Len(partial)]
  /\ pc' = [pc EXCEPT ![t] = "planned"]
  /\ UNCHANGED <<document, owner, requests, sent, outputs>>

Approved(t) ==
  /\ result = <<>>
  /\ t \in Force \/ source[t] = partial

Submit(t) ==
  /\ pc[t] = "planned"
  /\ atPost' = [atPost EXCEPT ![t] = Snapshot]
  /\ replies' = [replies EXCEPT ![t] = IF Approved(t) THEN <<202>> ELSE <<409>>]
  /\ pc' = [pc EXCEPT ![t] = IF Approved(t) THEN "queued" ELSE "rejected"]
  /\ owner' = IF Approved(t) THEN t ELSE owner
  /\ UNCHANGED <<document, plans, sent, outputs>>

Replay(t) ==
  /\ pc[t] \in Accepted /\ Len(replies[t]) <= Replays
  /\ replies' = [replies EXCEPT ![t] = Append(@, 202)]
  /\ UNCHANGED <<document, owner, pc, plans, atPost, sent, outputs>>

Start(t) ==
  /\ pc[t] = "queued" /\ \A k \in Keys : pc[k] # "busy"
  /\ pc' = [pc EXCEPT ![t] = "busy"]
  /\ outputs' = [outputs EXCEPT ![t] = IF t \in Force THEN <<>> ELSE source[t]]
  /\ sent' = [sent EXCEPT ![t] = Append(@, Len(outputs'[t]) + 1)]
  /\ UNCHANGED <<document, owner, plans, requests>>

Position(t) == sent[t][Len(sent[t])]
Success(t) ==
  /\ pc[t] = "busy"
  /\ outputs' = [outputs EXCEPT ![t] = Append(@, t)]
  /\ IF Position(t) < Items
     THEN /\ partial' = IF owner = t THEN outputs'[t] ELSE partial
          /\ sent' = [sent EXCEPT ![t] = Append(@, Position(t) + 1)]
          /\ UNCHANGED <<result, pc>>
     ELSE /\ pc' = [pc EXCEPT ![t] = "done"]
          /\ IF owner = t THEN partial' = <<>> /\ result' = outputs'[t] ELSE UNCHANGED document
          /\ UNCHANGED sent
  /\ UNCHANGED <<owner, plans, requests>>

Fail(t) ==
  /\ pc[t] = "busy" /\ Position(t) \in FailAt
  /\ pc' = [pc EXCEPT ![t] = "failed"]
  /\ UNCHANGED <<document, owner, plans, requests, sent, outputs>>

Idle == (\A t \in Keys : pc[t] \notin {"queued", "busy"}) /\ UNCHANGED vars
Next ==
  \/ \E t \in Keys : Plan(t) \/ Submit(t) \/ Replay(t)
  \/ \E t \in Keys : Start(t) \/ Success(t) \/ Fail(t)
  \/ Idle
Spec == Init /\ [][Next]_vars /\ \A t \in Keys : WF_vars(Start(t)) /\ WF_vars(Success(t))

Groups == Seq(0..Tabs)
TypeOK ==
  /\ partial \in Groups /\ Len(partial) < Items /\ result \in Groups /\ owner \in 0..Tabs
  /\ pc \in [Keys -> Accepted \cup {"new", "planned", "rejected"}]
  /\ source \in [Keys -> Groups] /\ quote \in [Keys -> 0..Items]
  /\ atPost \in [Keys -> [prefix : Groups, complete : BOOLEAN]]
  /\ replies \in [Keys -> Seq({202, 409})]
  /\ sent \in [Keys -> Seq(1..Items)] /\ outputs \in [Keys -> Groups]

\* Compare the actual response and queue effects with the document at the first POST.
Conflict(t) == atPost[t].complete \/ (t \notin Force /\ atPost[t].prefix # source[t])
Admission == \A t \in Keys : replies[t] # <<>> =>
  IF Conflict(t)
  THEN replies[t] = <<409>> /\ pc[t] = "rejected" /\ sent[t] = <<>> /\ owner # t
  ELSE Head(replies[t]) = 202 /\ pc[t] \in Accepted

Receipt == \A t \in Keys : Len(replies[t]) > 1 =>
  /\ replies[t] = [i \in 1..Len(replies[t]) |-> 202]
  /\ Len(replies[t]) <= Replays + 1

Prefix(t) == IF t \in Force THEN <<>> ELSE atPost[t].prefix
Suffix == \A t \in Keys : pc[t] \in Accepted =>
  /\ quote[t] = Items - Len(Prefix(t))
  /\ Len(sent[t]) <= quote[t]
  /\ sent[t] = [i \in 1..Len(sent[t]) |-> Len(Prefix(t)) + i]
  /\ pc[t] = "done" => /\ Len(sent[t]) = quote[t]
                        /\ outputs[t] = Prefix(t) \o [i \in 1..quote[t] |-> t]

OneWorker == \A a, b \in Keys : pc[a] = "busy" /\ pc[b] = "busy" => a = b
Settles == \A t \in Keys : (pc[t] = "queued") ~> (pc[t] \in {"done", "failed"})

Changed(t) == pc[t] = "rejected" /\ ~atPost[t].complete /\ atPost[t].prefix # source[t]
StaleDenied == \E t \in Keys : Changed(t) /\ source[t] = <<>> /\ pc[owner] = "failed"
ReplacedDenied == \E t \in Keys : Changed(t) /\ Len(atPost[t].prefix) = Len(source[t])
Resumed == \E t \in Keys : t \notin Force /\ pc[t] = "done" /\ sent[t] = <<2>> /\ result = outputs[t]
Forced == \E t \in Force : atPost[t].prefix # source[t] /\ sent[t] = <<1>>
Duplicate == \E t \in Keys : pc[t] = "failed" /\ Len(replies[t]) > 1 /\ source[t] # partial
FinishedDenied == \E t \in Force : pc[t] = "rejected" /\ atPost[t].complete
====
