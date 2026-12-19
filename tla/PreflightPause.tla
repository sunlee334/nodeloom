---- MODULE PreflightPause ----
(*
   Source read at a4ce2b476964926f773bad827c32ba7b156fae83 plus local changes.
   server/runtime/scheduler.ts:20-50,61-83,96-153,186-197
     queue, workers, pump, execute, paused, finish and wake.
   server/subscription.ts:13-17,34-92 UnsentJob, chatGPT, readTicket, request
     and generate. definitelyUnsent records the UnsentJob subtype, which
     preserves HTTP 503 for the caller of POST /api/job.
   bridge/service.ts:36-60 bridge /run, busy and the error response.
   tests/api/subscription.test.ts:155-165 missing ticket for a direct job.
   tests/api/queue-recovery.test.ts:370-470 independent GPT work after refusal.
   openspec/specs/local-runtime/spec.md:20-36,102-104
   openspec/changes/archive/2026-12-19-fix-canvas-execution-recovery/design.md:16

   One scheduler, its single external worker, one bridge. One or two approved,
   independent single-step GPT runs already in insertion order. No new runs,
   earlier attempts, cancellation, user intervention, crashes or retries.
   Storage succeeds with no competing writer. No isolation or durability claim.
   Jobs, results and their dispatch wrappers are valid and pass Problem through.
   The owner and step changes in the synchronous JS turns are indivisible.
   While a worker runs, redundant wakeups can only skip every waiting GPT job.
   Final step states remain visible after finish deletes completed queue entries.

   Each run can select one of Kinds at FailAt, otherwise succeeds. A missing
   ticket includes a local parse failure. Busy means the bridge is already
   occupied when this request arrives. Unsupported fails before the GPT turn.
   Remote is a generic bridge 503. HTTP never duplicates. With one outstanding
   request, net is both the wire and the bridge's program counter. Loss can
   drop the request or its reply. A timeout can precede or follow handling.
   It leaves the request alone, so the bridge can still finish after timeout.
   No clock bounds, leases, rate limiting, malformed replies or unrelated API
   jobs. Each enabled process, delivery and timer progresses under weak fairness.
   Loss has no fairness. Evidence records client observations before conversion.
   RuntimeQueue checks crashes, retries and duplicate replies separately.
*)
EXTENDS Naturals
CONSTANTS Items, FailAt, Kinds
Runs == 1..Items
Known == {"missing", "busy", "unsupported"}
Unclear == {"lost", "timeout", "remote"}
Modes == Known \cup Unclear \cup {"ok"}
EndStates == {"success", "failed", "uncertain"}

VARIABLES step, pc, owner, mode, evidence, status, net, http, definitelyUnsent
client == <<pc, owner, mode, evidence, status, definitelyUnsent>>
bridge == <<net, http>>
vars == <<step, client, bridge>>
Paused == \E i \in Runs : step[i] = "uncertain"
Waiting == \E i \in Runs : step[i] = "waiting"

Init == /\ step = [i \in Runs |-> "waiting"]
        /\ pc = "pump" /\ owner = 0 /\ mode = "none"
        /\ evidence = [i \in Runs |-> "none"] /\ status = 0 /\ definitelyUnsent = FALSE
        /\ net = "idle" /\ http = 0

Claim(i) ==
  /\ pc = "pump" /\ ~Paused /\ step[i] = "waiting"
  /\ \A j \in 1..(i-1) : step[j] # "waiting"
  /\ step' = [step EXCEPT ![i] = "running"]
  /\ owner' = i /\ pc' = "ticket" /\ status' = 0 /\ definitelyUnsent' = FALSE
  /\ UNCHANGED <<mode, evidence, bridge>>

StopPump ==
  /\ pc = "pump" /\ (Paused \/ ~Waiting)
  /\ pc' = "idle"
  /\ UNCHANGED <<step, owner, mode, evidence, status, bridge, definitelyUnsent>>

ReadTicket(m) ==
  /\ pc = "ticket" /\ m \in (IF owner \in FailAt THEN Kinds ELSE {"ok"})
  /\ mode' = m
  /\ pc' = IF m = "missing" THEN "map" ELSE "send"
  /\ evidence' = IF m = "missing" THEN [evidence EXCEPT ![owner] = m] ELSE evidence
  /\ UNCHANGED <<step, owner, status, bridge, definitelyUnsent>>

Send ==
  /\ pc = "send" /\ net = "idle"
  /\ net' = "request" /\ pc' = "wait" /\ http' = 0
  /\ UNCHANGED <<step, owner, mode, evidence, status, definitelyUnsent>>

Arrive ==
  /\ net = "request" /\ net' = "handle"
  /\ UNCHANGED <<step, client, http>>

Respond ==
  /\ net = "handle" /\ net' = "reply"
  /\ http' = CASE mode = "busy" -> 409
               [] mode = "unsupported" -> 422
               [] mode = "remote" -> 503
               [] OTHER -> 200
  /\ UNCHANGED <<step, client>>

Receive ==
  /\ pc = "wait" /\ net = "reply"
  /\ pc' = "map" /\ net' = "idle"
  /\ evidence' = [evidence EXCEPT ![owner] = IF mode \in {"timeout", "lost"} THEN "ok" ELSE mode]
  /\ UNCHANGED <<step, owner, mode, status, http, definitelyUnsent>>

Drop ==
  /\ mode = "lost" /\ net \in {"request", "reply"}
  /\ net' = "lost"
  /\ UNCHANGED <<step, client, http>>

FetchError ==
  /\ pc = "wait" /\ net = "lost"
  /\ pc' = "map" /\ net' = "idle"
  /\ evidence' = [evidence EXCEPT ![owner] = "lost"]
  /\ UNCHANGED <<step, owner, mode, status, http, definitelyUnsent>>

Timeout ==
  /\ pc = "wait" /\ mode = "timeout"
  /\ pc' = "map"
  /\ evidence' = [evidence EXCEPT ![owner] = "timeout"]
  /\ UNCHANGED <<step, owner, mode, status, bridge, definitelyUnsent>>

Late ==
  /\ net = "reply" /\ pc # "wait" /\ net' = "idle"
  /\ UNCHANGED <<step, client, http>>

MapProblem ==
  /\ pc = "map" /\ pc' = "record"
  /\ definitelyUnsent' = (evidence[owner] = "missing" \/ (evidence[owner] = "busy" /\ http = 409))
  /\ status' = CASE evidence[owner] = "missing" -> 503
                 [] evidence[owner] = "timeout" -> 504
                 [] evidence[owner] = "lost" -> 503
                 [] http = 200 -> 200
                 [] OTHER -> IF http = 422 THEN 422 ELSE 503
  /\ UNCHANGED <<step, owner, mode, evidence, bridge>>

Record ==
  /\ pc = "record"
  /\ step' = [step EXCEPT ![owner] = IF status = 200 THEN "success"
                                     ELSE IF ~definitelyUnsent /\ (status >= 500 \/ status = 429) THEN "uncertain"
                                     ELSE "failed"]
  /\ pc' = "pump" /\ owner' = 0
  /\ UNCHANGED <<mode, evidence, status, bridge, definitelyUnsent>>

Done == pc = "idle" /\ net = "idle" /\ UNCHANGED vars
Next == \/ \E i \in Runs : Claim(i)
        \/ StopPump
        \/ \E m \in Modes : ReadTicket(m)
        \/ Send \/ Arrive \/ Respond \/ Receive \/ Drop \/ FetchError
        \/ Timeout \/ Late \/ MapProblem \/ Record \/ Done
Spec == /\ Init /\ [][Next]_vars
        /\ WF_vars(\E i \in Runs : Claim(i)) /\ WF_vars(StopPump)
        /\ WF_vars(\E m \in Modes : ReadTicket(m)) /\ WF_vars(Send)
        /\ WF_vars(Arrive) /\ WF_vars(Respond) /\ WF_vars(Receive)
        /\ WF_vars(FetchError) /\ WF_vars(Timeout) /\ WF_vars(Late)
        /\ WF_vars(MapProblem) /\ WF_vars(Record)

TypeOK ==
  /\ step \in [Runs -> EndStates \cup {"waiting", "running"}]
  /\ owner \in 0..Items /\ pc \in {"pump","ticket","send","wait","map","record","idle"}
  /\ mode \in Modes \cup {"none"} /\ evidence \in [Runs -> Modes \cup {"none"}]
  /\ net \in {"idle","request","handle","reply","lost"}
  /\ definitelyUnsent \in BOOLEAN
  /\ http \in {0,200,409,422,503} /\ status \in {0,200,409,422,503,504}
Owned ==
  /\ (owner = 0) = (pc \in {"pump","idle"})
  /\ \A i \in Runs : (owner = i) = (step[i] = "running")
Ordered == \A i \in Runs : step[i] # "waiting" =>
             \A j \in 1..(i-1) : step[j] \in {"failed","success"}
KnownFails == \A i \in Runs : step[i] \in EndStates /\ evidence[i] \in Known =>
                step[i] = "failed"
UncertaintyPauses == \A i \in Runs : step[i] \in EndStates /\ evidence[i] \in Unclear =>
                       step[i] = "uncertain" /\ Paused
ReplySucceeds == \A i \in Runs : step[i] \in EndStates /\ evidence[i] = "ok" =>
                   step[i] = "success"
IndependentProgress ==
  <> (/\ pc = "idle" /\ net = "idle"
      /\ \A i \in Runs : step[i] \in EndStates \/
           (\E j \in 1..(i-1) : evidence[j] \in Unclear /\ step[j] = "uncertain"))

MissingTicket == pc = "map" /\ evidence[owner] = "missing" /\ net = "idle" /\ http = 0
BusyReply == pc = "map" /\ evidence[owner] = "busy" /\ http = 409
UnsupportedReply == pc = "map" /\ http = 422
PausedWithWaiting == pc = "idle" /\ Paused /\ Waiting
DroppedRequest == net = "lost" /\ http = 0
DroppedReply == net = "lost" /\ http = 200
LateResponse == pc = "idle" /\ net = "reply"
IndependentDone == pc = "idle" /\ step[1] = "failed" /\ step[2] = "success"
====
