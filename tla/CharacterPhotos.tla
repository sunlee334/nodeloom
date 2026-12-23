---- MODULE CharacterPhotos ----
(*
  Source read at 79d34f23b52788839783c7948618f02dcaefb838 plus local changes.
  src/character/useCharacterPhotos.ts:1-46, useCharacterPhotos shares key,
  result, current and the effect's AbortController with then and catch.
  src/http.ts:4-37 request and src/api.ts:192-193,205 characterPhotos and msg.
  src/campaign/Director.tsx:99-102,133-142,154-162 checks portraits
  and product separately. Each hook instance has its own selection.

  One mounted hook on a JS event loop. Keys represent ordered arrays of
  stable asset IDs. Only the last result is cached, including errors.
  Steps bounds committed selections and retries. The next user edit sees
  the prior effect. A callback can run between a render and its cleanup.
  An effect cleans up its previous controller before starting another.
  Each callback and its state update run without reentry. Closing runs
  cleanup and discards local state. Aborted tracks requests stopped while
  still pending, even after a late callback arrives.

  Calls store each request's key and eventual response class. FailAt
  rejects the promise. Replies models one metadata defect at a time.
  Assume typed JSON fields, stable content per asset, and equality of
  hashes identifies duplicate content. No server writes, clock, timeouts,
  UI rendering, React scheduling priorities or hash computation.
  Progress assumes each scheduled effect and promise callback eventually
  runs, including abort rejection. User choices have no fairness.
*)
EXTENDS Naturals, Sequences, FiniteSets

CONSTANTS Items, Steps, FailAt, Replies
VARIABLES phase, edits, key, calls, active, pending, catching, aborted, result, error
screen == <<phase, edits, key>>
requests == <<calls, active, pending, catching, aborted>>
cache == <<result, error>>
vars == <<screen, requests, cache>>

Forward == [i \in 1..Items |-> i]
Other == IF Items = 1 THEN <<2>> ELSE [i \in 1..Items |-> Items + 1 - i]
Keys == {<<>>, Forward, Other}
Classes == {"ok", "short", "order", "hash", "width", "height", "duplicate", "reject"}

\* Defects affect the last photo or exchange two IDs without changing length.
Photos(k, kind) ==
  LET n == Len(k)
      p == [i \in 1..n |-> [id |-> k[i], hash |-> k[i], width |-> 1, height |-> 1]]
  IN CASE kind = "short"     -> SubSeq(p, 1, n - 1)
       [] kind = "order"     -> [p EXCEPT ![1] = p[n], ![n] = p[1]]
       [] kind = "hash"      -> [p EXCEPT ![n].hash = 0]
       [] kind = "width"     -> [p EXCEPT ![n].width = 0]
       [] kind = "height"    -> [p EXCEPT ![n].height = 0]
       [] kind = "duplicate" -> [p EXCEPT ![n].hash = p[1].hash]
       [] OTHER              -> p

Valid(k, p) ==
  /\ Len(p) = Len(k)
  /\ \A j \in DOMAIN p :
       /\ p[j].id = k[j]
       /\ p[j].hash # 0
       /\ p[j].width > 0 /\ p[j].height > 0

Current == result # 0 /\ calls[result].ids = key
View ==
  IF phase = "closed" \/ key = <<>> THEN "none"
  ELSE IF ~Current THEN "checking"
  ELSE IF error THEN "retry"
  ELSE LET p == Photos(key, calls[result].kind)
       IN IF Cardinality({p[j].hash : j \in DOMAIN p}) # Len(key)
          THEN "duplicate" ELSE "ready"

Init ==
  /\ phase = "idle" /\ edits = 0 /\ key = <<>>
  /\ calls = <<>> /\ active = 0 /\ pending = {} /\ catching = {} /\ aborted = {}
  /\ result = 0 /\ error = FALSE

Select(k) ==
  /\ phase = "idle" /\ edits < Steps /\ k # key
  /\ key' = k /\ edits' = edits + 1 /\ phase' = "effect"
  /\ UNCHANGED <<requests, cache>>

Retry ==
  /\ phase = "idle" /\ edits < Steps /\ View = "retry"
  /\ result' = 0 /\ error' = FALSE
  /\ edits' = edits + 1 /\ phase' = "effect"
  /\ UNCHANGED <<key, requests>>

Cleanup == aborted \cup ({active} \cap pending)

Effect ==
  /\ phase = "effect"
  /\ aborted' = Cleanup /\ phase' = "idle"
  /\ IF Current \/ key = <<>>
     THEN /\ active' = 0 /\ UNCHANGED <<calls, pending>>
     ELSE LET i == Len(calls) + 1 IN
          /\ active' = i /\ pending' = pending \cup {i}
          /\ \E kind \in (IF i \in FailAt THEN {"reject"} ELSE Replies) :
               calls' = Append(calls, [ids |-> key, kind |-> kind])
  /\ UNCHANGED <<edits, key, catching, cache>>

Close ==
  /\ phase # "closed"
  /\ phase' = "closed" /\ aborted' = Cleanup /\ active' = 0
  /\ result' = 0 /\ error' = FALSE
  /\ UNCHANGED <<edits, key, calls, pending, catching>>

Publish(i, failed) ==
  /\ result' = i /\ error' = failed /\ phase' = "effect"

Reply(i) ==
  /\ i \in pending \ catching
  /\ LET call == calls[i] IN
     IF call.kind = "reject" \/
        (i \notin aborted /\ ~Valid(call.ids, Photos(call.ids, call.kind)))
     THEN /\ catching' = catching \cup {i}
          /\ UNCHANGED <<pending, phase, cache>>
     ELSE /\ pending' = pending \ {i}
          /\ UNCHANGED catching
          /\ IF i \in aborted THEN UNCHANGED <<phase, cache>> ELSE Publish(i, FALSE)
  /\ UNCHANGED <<edits, key, calls, active, aborted>>

Catch(i) ==
  /\ i \in catching
  /\ catching' = catching \ {i} /\ pending' = pending \ {i}
  /\ IF i \notin aborted THEN Publish(i, TRUE) ELSE UNCHANGED <<phase, cache>>
  /\ UNCHANGED <<edits, key, calls, active, aborted>>

Done == phase = "closed" /\ pending = {} /\ UNCHANGED vars
Next == \/ \E k \in Keys : Select(k)
        \/ Retry \/ Effect \/ Close \/ Done
        \/ \E i \in 1..Steps : Reply(i) \/ Catch(i)
Spec == /\ Init /\ [][Next]_vars /\ WF_vars(Effect)
        /\ \A i \in 1..Steps : WF_vars(Reply(i)) /\ WF_vars(Catch(i))

TypeOK ==
  /\ phase \in {"idle", "effect", "closed"} /\ key \in Keys /\ edits \in 0..Steps
  /\ calls \in Seq([ids : Keys \ {<<>>}, kind : Classes]) /\ Len(calls) <= edits
  /\ active \in 0..Len(calls) /\ result \in 0..Len(calls) /\ error \in BOOLEAN
  /\ pending \subseteq (DOMAIN calls) /\ catching \subseteq pending
  /\ aborted \subseteq (DOMAIN calls)

Owned ==
  /\ pending \ aborted = ({active} \cap pending)
  /\ active # 0 => active = Len(calls) /\ active \notin aborted
  /\ phase = "closed" => active = 0 /\ result = 0
  /\ phase = "idle" =>
       IF View = "checking" THEN active \in pending /\ calls[active].ids = key
       ELSE active = 0

CurrentOnly ==
  /\ result # 0 => result \notin (pending \cup aborted)
  /\ View \in {"ready", "retry", "duplicate"} => calls[result].ids = key
  /\ key = <<>> => View = "none"

Checked ==
  /\ result # 0 => error = (calls[result].kind \notin {"ok", "duplicate"})
  /\ View = "ready" => calls[result].kind = "ok"
  /\ View = "duplicate" => calls[result].kind = "duplicate"

Settles == \A i \in 1..Steps : (i \in pending) ~> (i \notin pending)
LeavesChecking == (View = "checking") ~> (View # "checking")

Cleared == key = <<>> /\ result # 0 /\ phase = "idle"
Cached == edits = 3 /\ Len(calls) = 1 /\ View = "ready" /\ phase = "idle"
Overtaken == View = "ready" /\ \E i \in pending \cap aborted : calls[i].ids # key
SameKey == View = "ready" /\ \E i \in pending \cap aborted : calls[i].ids = key
LateFailure == View = "ready" /\ catching \cap aborted # {}
ClosedDuringCheck == phase = "closed" /\ pending # {}
Invalid == View = "retry" /\ calls[result].kind # "reject"
Duplicate == View = "duplicate"
Retried == View = "ready" /\ result = 2 /\ calls[1].kind = "reject" /\ calls[1].ids = key
====
