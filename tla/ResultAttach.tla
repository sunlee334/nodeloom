---- MODULE ResultAttach ----
(*
   Source read at 79d34f23b52788839783c7948618f02dcaefb838 plus local changes.
   server/storage/runs.ts:95-112,128-163,183-212 changeFor, create, save, owner, append
   server/storage/documents.ts:20-104 changes, write, save, revision, attach
   server/storage/transaction.ts:3-13 atomic
   shared/runtime.ts:36-119 inputsKey, applyChange, mergeFeed
   server/app.ts:124-176 workspace GET and PUT
   src/api.ts:9-16,174-190 revision, observe, save
   src/http.ts:4-43 request, ApiError and json
   src/app/workspace.ts:67-111 flush, receive, dirty, latest
   src/runs/useQueue.ts:67-113 refresh and serialized event reads

   One node, one workspace. Run IDs increase at approval. Each accepted
   run has one finished output to deliver in arbitrary order. These are
   already computed and recoverable, independent of provider availability.
   The key abstracts an input path including defaults. Output IDs are
   distinct and part of inputsKey. A new prompt, change upstream or
   deletion changes the key. Reverting to identical inputs, step choices,
   cancellation and undo are outside this model.

   Each tab began at workspace revision 1, before any results. Each edits
   once. Tab one optionally changes the key. Other edits preserve the key.
   A feed response can contain any committed prefix before a save. Ignore
   events without patches and number the rest in log order. A stale save
   carries its frozen prefix cursor. Publish and replay must each compare
   the inputs before replacing output. Tabs share one base revision so
   at most one write may win, even if the network duplicates requests.
   Legacy tabs lack a cursor, revision or both.

   One JS server with one synchronous SQLite connection. BEGIN IMMEDIATE
   excludes any writer between reading latest_execution, workspace_head,
   canvas_documents and run_events and committing their changes. A server
   crash before commit has no effect. After commit the rows survive.
   The ledger of observed decisions is a history variable for checks.
   Restart reopens the same database. Volatile HTTP connections may fail
   separately. No clock bounds. A lost fetch or a timeout reports failure,
   without withdrawing a sent PUT. A user may retry it. Delivery is weakly
   fair for retained messages, as are processing, restart, and timeouts
   when enabled. Loss, copies, retries and crashes have no fairness.
*)
EXTENDS Naturals, Sequences, FiniteSets

CONSTANTS Runs, Tabs, Retries, Faults
Jobs == 1..Runs
Clients == 1..Tabs
Attempts == 1..(Retries + 1)
Message == Clients \X Attempts
Doc == [key : 0..1, output : 0..Runs]
Initial == [key |-> 0, output |-> 0]
Local(t) == [Initial EXCEPT !.key = IF t = 1 /\ "edit" \in Faults THEN 1 ELSE 0]
States == {"idle", "waiting", "failed", "saved", "conflict"}

VARIABLES head, planned, ledger, patches, doc, writes, savedAt,
          phase, attempt, cursor, view, puts, replies, up, crashes, interrupted

database == <<head, planned, ledger, patches, doc, writes, savedAt>>
browser == <<phase, attempt, cursor, view>>
wire == <<puts, replies>>
server == <<up, crashes, interrupted>>
vars == <<database, browser, wire, server>>
Finished == {ledger[k].run : k \in 1..Len(ledger)}
Last == Len(patches)

Init ==
  /\ head = 0 /\ planned = [i \in Jobs |-> Initial]
  /\ ledger = <<>> /\ patches = <<>> /\ doc = Initial /\ writes = <<>> /\ savedAt = 0
  /\ phase = [t \in Clients |-> "idle"] /\ attempt = [t \in Clients |-> 0]
  /\ cursor = [t \in Clients |-> 0] /\ view = [t \in Clients |-> Local(t)]
  /\ puts = {} /\ replies = {}
  /\ up = TRUE /\ crashes = 0 /\ interrupted = FALSE

Approve ==
  /\ up /\ head < Runs
  /\ head' = head + 1
  /\ planned' = [planned EXCEPT ![head + 1] = doc]
  /\ UNCHANGED <<ledger, patches, doc, writes, savedAt, browser, wire, server>>

Publish(i) ==
  /\ up /\ i <= head /\ i \notin Finished
  /\ LET attach == i = head /\ planned[i] = doc
     IN /\ doc' = IF attach THEN [doc EXCEPT !.output = i] ELSE doc
        /\ patches' = IF attach THEN Append(patches, i) ELSE patches
        /\ ledger' = Append(ledger, [run |-> i, observed |-> doc, newest |-> head, linked |-> attach])
  /\ UNCHANGED <<head, planned, writes, savedAt, browser, wire, server>>

RECURSIVE Replay(_, _, _)
Replay(base, first, through) ==
  IF first > through THEN base
  ELSE LET i == patches[first]
           next == IF planned[i] = base THEN [base EXCEPT !.output = i] ELSE base
       IN Replay(next, first + 1, through)

Begin(t, n) ==
  /\ phase[t] = "idle" /\ n <= Last
  /\ view' = [view EXCEPT ![t] = Replay(Local(t), 1, n)]
  /\ cursor' = [cursor EXCEPT ![t] = n]
  /\ attempt' = [attempt EXCEPT ![t] = 1]
  /\ phase' = [phase EXCEPT ![t] = "waiting"]
  /\ puts' = puts \cup {<<t, 1>>}
  /\ UNCHANGED <<database, replies, server>>

Retry(t) ==
  /\ phase[t] = "failed" /\ attempt[t] <= Retries
  /\ attempt' = [attempt EXCEPT ![t] = @ + 1]
  /\ phase' = [phase EXCEPT ![t] = "waiting"]
  /\ puts' = puts \cup {<<t, attempt[t] + 1>>}
  /\ UNCHANGED <<view, cursor, database, replies, server>>

HasCursor == "missingCursor" \notin Faults
HasRevision == "missingRevision" \notin Faults

Store(m, copy) ==
  /\ up /\ m \in puts /\ (copy => "duplicate" \in Faults)
  /\ LET t == m[1]
         ok == HasCursor /\ HasRevision /\ Len(writes) = 0
         merged == IF HasCursor THEN Replay(view[t], cursor[t] + 1, Last) ELSE view[t]
     IN /\ writes' = IF ok THEN Append(writes, t) ELSE writes
        /\ savedAt' = IF ok THEN Last ELSE savedAt
        /\ doc' = IF ok THEN merged ELSE doc
        /\ replies' = replies \cup {<<m, ok>>}
  /\ puts' = IF copy THEN puts ELSE puts \ {m}
  /\ UNCHANGED <<head, planned, ledger, patches, browser, server>>

Receive(r, copy) ==
  /\ r \in replies /\ (copy => "duplicate" \in Faults)
  /\ LET t == r[1][1]
         current == phase[t] = "waiting" /\ attempt[t] = r[1][2]
         status == IF r[2] THEN "saved" ELSE "conflict"
     IN phase' = IF current THEN [phase EXCEPT ![t] = status] ELSE phase
  /\ replies' = IF copy THEN replies ELSE replies \ {r}
  /\ UNCHANGED <<attempt, view, cursor, puts, database, server>>

DropPut(m) ==
  /\ "loss" \in Faults /\ m \in puts
  /\ puts' = puts \ {m}
  /\ UNCHANGED <<replies, database, browser, server>>

DropReply(r) ==
  /\ "loss" \in Faults /\ r \in replies
  /\ replies' = replies \ {r}
  /\ UNCHANGED <<puts, database, browser, server>>

Timeout(t) ==
  /\ "loss" \in Faults /\ phase[t] = "waiting"
  /\ phase' = [phase EXCEPT ![t] = "failed"]
  /\ UNCHANGED <<attempt, view, cursor, database, wire, server>>

Crash ==
  /\ up /\ "crash" \in Faults /\ crashes < 2
  /\ interrupted' = (interrupted \/ (Last > 0 /\ Len(writes) > 0))
  /\ up' = FALSE /\ crashes' = crashes + 1
  /\ UNCHANGED <<database, browser, wire>>

Restart ==
  /\ ~up /\ up' = TRUE
  /\ UNCHANGED <<crashes, interrupted, database, browser, wire>>

Idle ==
  /\ up /\ Len(ledger) = Runs /\ puts = {} /\ replies = {}
  /\ \A t \in Clients : phase[t] \notin {"waiting", "idle"}
  /\ UNCHANGED vars

Responses == Message \X BOOLEAN
Next ==
  \/ Approve \/ Crash \/ Restart \/ Idle
  \/ \E i \in Jobs : Publish(i)
  \/ \E t \in Clients, n \in 0..Runs : Begin(t, n)
  \/ \E t \in Clients : Retry(t) \/ Timeout(t)
  \/ \E m \in Message : Store(m, FALSE) \/ Store(m, TRUE) \/ DropPut(m)
  \/ \E r \in Responses : Receive(r, FALSE) \/ Receive(r, TRUE) \/ DropReply(r)

Spec ==
  /\ Init /\ [][Next]_vars
  /\ WF_vars(Approve) /\ WF_vars(Restart)
  /\ \A i \in Jobs : WF_vars(Publish(i))
  /\ \A t \in Clients : WF_vars(Begin(t, 0)) /\ WF_vars(Timeout(t))
  /\ \A m \in Message : WF_vars(Store(m, FALSE))
  /\ \A r \in Responses : WF_vars(Receive(r, FALSE))

TypeOK ==
  /\ head \in 0..Runs /\ planned \in [Jobs -> Doc] /\ doc \in Doc
  /\ ledger \in Seq([run : Jobs, observed : Doc, newest : Jobs, linked : BOOLEAN])
  /\ patches \in Seq(Jobs) /\ writes \in Seq(Clients) /\ savedAt \in 0..Last
  /\ phase \in [Clients -> States] /\ attempt \in [Clients -> 0..(Retries + 1)]
  /\ cursor \in [Clients -> 0..Last] /\ view \in [Clients -> Doc]
  /\ puts \subseteq Message /\ replies \subseteq Responses
  /\ up \in BOOLEAN /\ crashes \in 0..2 /\ interrupted \in BOOLEAN

LatestOnly ==
  \A k \in 1..Len(ledger) :
    LET e == ledger[k] IN e.linked = (e.run = e.newest /\ e.observed = planned[e.run])

PublishedOnce ==
  /\ Len(ledger) = Cardinality(Finished)
  /\ LET accepted == SelectSeq(ledger, LAMBDA e : e.linked)
     IN patches = [k \in 1..Len(accepted) |-> accepted[k].run]

VersionChecked == Len(writes) <= 1 /\ (Len(writes) > 0 => HasCursor /\ HasRevision)
KeptEdit == doc.key = (IF Len(writes) = 0 THEN 0 ELSE Local(writes[1]).key)
Acknowledged ==
  /\ \A t \in Clients : phase[t] = "saved" => writes = <<t>>
  /\ \A r \in replies : r[2] => writes = <<r[1][1]>>

\* Independently find the newest result for this input among accepted patches.
LastFor(key, n) ==
  LET ids == {0} \cup {patches[k] : k \in {j \in 1..n : planned[patches[j]].key = key}}
  IN CHOOSE id \in ids : \A other \in ids : id >= other

CurrentOutput == doc.output = LastFor(doc.key, Last)
LocalEdits == \A t \in Clients :
  /\ view[t].key = Local(t).key
  /\ view[t].output = LastFor(Local(t).key, cursor[t])

Settled == <>(Len(ledger) = Runs)
Answered == \A t \in Clients : phase[t] = "waiting" ~> phase[t] \in {"saved", "failed", "conflict"}

Superseded == \E k \in 1..Len(ledger) : ledger[k].run # ledger[k].newest /\ ~ledger[k].linked
InputChanged == \E k \in 1..Len(ledger) : ledger[k].observed.key # planned[ledger[k].run].key
Replayed == Last > 0 /\ Len(writes) = 1 /\ cursor[writes[1]] < savedAt /\ doc.output = patches[Last]
PartialView == Last = 2 /\ cursor[1] = 1 /\ view[1].output = patches[1]
Contended == \E t \in Clients : phase[t] = "conflict"
OldTab == ~HasCursor /\ ~HasRevision /\ phase[1] = "conflict"
Repeated == Len(writes) = 1 /\ <<1, 1>> \in puts
Retried == attempt[1] = 3 /\ <<1, 1>> \in puts
Recovered == interrupted /\ up /\ Last > 0 /\ phase[1] = "saved"
====
