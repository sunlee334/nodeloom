---- MODULE LocalJobs ----
(*
   Source read at 34a2b1fd0333845244963451374cf1a61b361544 plus local changes.
   server/app.ts blob 6fcb1daf2a33d371fce6abcbc72906db5017abfb.
   server/app.ts:35-57,196-271, createApp, POST /api/job, busy and jobs.
   server/storage/history.ts:61-93, previous and reserve, blob 86a407320490b07ffd0721023015d92637f2ca16.
   Direct /api/job calls only. RuntimeQueue covers background work.
   One Node process and one synchronous SQLite connection. No competing
   writers. The SELECT, decision and primary-key INSERT have no intervening
   await. The job and optional snapshot commit as one transaction.
   Committed rows survive process restart. A different request includes
   a conflicting snapshot. Failed reservations stop before dispatch.
   A reserved or committed handler still owns the JS turn. A crash may
   intervene before execute or the HTTP response. Other handlers wait.

   Each call is an independent delivery of a valid parsed job. Calls beyond
   Keys repeat id 1, with a different serialized request if in Changed.
   Any delivery can be next, including retries after a lost response. A
   dropped request is an omitted delivery. A disconnect changes no durable
   state directly. An aborted execution can reject through FailAt. No caller clock or provider protocol.
   Counts track execute invocations and usage UPDATEs (even JSON null)
   across crashes. The job's usage bit records a durable UPDATE. Provider
   charges and exact cached bytes lie outside this model.

   execute and asset saves can reject for any id in FailAt. One save phase
   stands for zero or more saves or validation after the usage write.
   Assume successful storage and response serialization, no power loss,
   and eventual settlement of outstanding work for the progress check.
   Pending records have no automatic recovery. Crash has no fairness.
*)
EXTENDS Naturals, FiniteSets
CONSTANTS Calls, Keys, Changed, FailAt, Crashes
VARIABLES pc, busy, online, crashes, jobs, dispatches, writes
server == <<pc, busy, online, crashes>>
history == <<dispatches, writes>>
vars == <<server, jobs, history>>

Requests == 1..Calls
Ids == 1..Keys
Id(i) == IF i <= Keys THEN i ELSE 1
Body(i) == IF i \in Changed THEN "changed" ELSE "original"
Empty == [request |-> "none", result |-> "none", usage |-> FALSE]
Results == {"ok", "error"}
Working == {"reserved", "running", "saving", "committed"}
Active == {i \in Requests : pc[i] \in Working}
CanReceive == online /\ \A i \in Requests : pc[i] \notin {"reserved", "committed"}

Init ==
  /\ pc = [i \in Requests |-> "sent"]
  /\ busy = FALSE /\ online = TRUE /\ crashes = 0
  /\ jobs = [k \in Ids |-> Empty]
  /\ dispatches = [k \in Ids |-> 0]
  /\ writes = [k \in Ids |-> 0]

\* Lines 125-133. Even while busy, the handler consults an existing row first.
\* Both pending cases return 409. Track whether the original call survived
\* so a duplicate arriving before a crash cannot witness a post-crash replay.
Pending(i) == IF \E j \in Active : Id(j) = Id(i) THEN "blocked" ELSE "orphan"
Existing(i, row) ==
  IF row.request # Body(i) THEN "conflict"
  ELSE IF row.result = "pending" THEN Pending(i)
  ELSE IF row.result = "error" THEN "cachedError" ELSE "cachedOK"

Receive(i) ==
  LET k == Id(i) IN
  /\ CanReceive /\ pc[i] = "sent"
  /\ IF jobs[k] # Empty
     THEN /\ pc' = [pc EXCEPT ![i] = Existing(i, jobs[k])]
          /\ UNCHANGED <<jobs, busy>>
     ELSE IF busy
     THEN /\ pc' = [pc EXCEPT ![i] = "busy"]
          /\ UNCHANGED <<jobs, busy>>
     ELSE /\ jobs' = [jobs EXCEPT ![k] = [request |-> Body(i), result |-> "pending", usage |-> FALSE]]
          /\ pc' = [pc EXCEPT ![i] = "reserved"]
          /\ busy' = TRUE
  /\ UNCHANGED <<online, crashes, history>>

\* Lines 137-143. Dispatch yields to other requests. Resolution records usage.
Dispatch(i) ==
  /\ pc[i] = "reserved"
  /\ dispatches' = [dispatches EXCEPT ![Id(i)] = @ + 1]
  /\ pc' = [pc EXCEPT ![i] = "running"]
  /\ UNCHANGED <<jobs, writes, busy, online, crashes>>

Resolve(i) ==
  /\ pc[i] = "running"
  /\ writes' = [writes EXCEPT ![Id(i)] = @ + 1]
  /\ pc' = [pc EXCEPT ![i] = "saving"]
  /\ jobs' = [jobs EXCEPT ![Id(i)].usage = TRUE]
  /\ UNCHANGED <<dispatches, busy, online, crashes>>

\* Lines 144-157. Failures before or after usage keep any existing usage.
Commit(i, result) ==
  /\ jobs' = [jobs EXCEPT ![Id(i)].result = result]
  /\ pc' = [pc EXCEPT ![i] = "committed"]
  /\ UNCHANGED <<history, busy, online, crashes>>

Succeed(i) == /\ pc[i] = "saving" /\ Commit(i, "ok")
Fail(i) == /\ Id(i) \in FailAt /\ pc[i] \in {"running", "saving"}
           /\ Commit(i, "error")

Respond(i) ==
  /\ pc[i] = "committed"
  /\ pc' = [pc EXCEPT ![i] = jobs[Id(i)].result]
  /\ busy' = FALSE
  /\ UNCHANGED <<jobs, history, online, crashes>>

Crash ==
  /\ online /\ crashes < Crashes
  /\ crashes' = crashes + 1 /\ online' = FALSE
  /\ pc' = [i \in Requests |-> IF i \in Active THEN "lost" ELSE pc[i]]
  /\ busy' = FALSE
  /\ UNCHANGED <<jobs, history>>

Restart ==
  /\ ~online /\ online' = TRUE
  /\ UNCHANGED <<jobs, history, pc, busy, crashes>>

Done == online /\ Active = {} /\ (\A i \in Requests : pc[i] # "sent") /\ UNCHANGED vars
Next == \/ \E i \in Requests : Receive(i) \/ Dispatch(i) \/ Resolve(i)
                                \/ Succeed(i) \/ Fail(i) \/ Respond(i)
        \/ Crash \/ Restart \/ Done

Spec == /\ Init /\ [][Next]_vars
        /\ WF_vars(Restart)
        /\ \A i \in Requests : WF_vars(Receive(i)) /\ WF_vars(Dispatch(i))
                              /\ WF_vars(Resolve(i) \/ Fail(i) \/ Succeed(i))
                              /\ WF_vars(Respond(i))

TypeOK ==
  /\ pc \in [Requests -> Working \cup Results \cup
            {"sent", "conflict", "blocked", "orphan", "busy", "cachedOK", "cachedError", "lost"}]
  /\ jobs \in [Ids -> [request : {"none", "original", "changed"}, result : Results \cup {"none", "pending"}, usage : BOOLEAN]]
  /\ dispatches \in [Ids -> 0..Calls] /\ writes \in [Ids -> 0..Calls]
  /\ busy \in BOOLEAN /\ online \in BOOLEAN /\ crashes \in 0..Crashes
Exclusive == Cardinality(Active) <= 1 /\ busy = (Active # {})
DispatchOnce == \A k \in Ids : dispatches[k] <= 1
UsageOnce == \A k \in Ids : /\ writes[k] <= 1 /\ writes[k] <= dispatches[k]
                            /\ jobs[k].usage = (writes[k] = 1)
Reserved == \A k \in Ids : dispatches[k] > 0 => jobs[k].request # "none"
ReplaySafe ==
  \A i \in Requests :
    LET row == jobs[Id(i)] IN
    /\ pc[i] \in {"ok", "cachedOK"} => row.result = "ok" /\ writes[Id(i)] = 1
    /\ pc[i] \in {"error", "cachedError"} => row.result = "error"
    /\ pc[i] \in {"ok", "error", "blocked", "orphan", "cachedOK", "cachedError"} => row.request = Body(i)
    /\ pc[i] = "conflict" => row.request # Body(i)
Released == busy ~> ~busy

\* Each predicate is checked on its own smallest input.
Seen(p) == \E i \in Requests : pc[i] = p
DuplicateBlocked == Seen("running") /\ Seen("blocked")
OtherBusy == Seen("running") /\ Seen("busy")
Conflict == Seen("conflict") /\ Seen("ok")
Replayed == Seen("cachedOK")
ErrorReplayed == Seen("cachedError") /\ writes[1] = 0
SaveFailed == Seen("error") /\ writes[1] = 1
BeforeDispatch == online /\ Seen("lost") /\ Seen("orphan") /\ dispatches[1] = 0
AfterDispatch == online /\ Seen("lost") /\ Seen("orphan") /\ dispatches[1] = 1 /\ writes[1] = 0
AfterUsage == online /\ Seen("lost") /\ Seen("orphan") /\ writes[1] = 1
BeforeReply == online /\ Seen("lost") /\ Seen("cachedOK")
====
