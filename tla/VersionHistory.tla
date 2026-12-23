---- MODULE VersionHistory ----
(*
  Source read at 79d34f23b52788839783c7948618f02dcaefb838 plus local changes.
  server/storage/history.ts:91-100,143-166,174-178 canvas_versions, saveVersion, version
  server/app.ts:64-81,120,275-286 createApp, GET and POST /api/versions
  src/http.ts:4-43 request and src/api.ts:116-117,208 saveVersion, version and uid
  src/studio/ResultStudio.tsx:66-241,871-1030 act, dialog, locked, Versions, retryId, index
  src/app/App.tsx:494-498,549-620,1435-1451 restore, selectCanvas and current canvas
  src/studio/restore.ts:4-14 forkVersion, src/app/workspace.ts:157-161 switchTo

  One mounted dialog after history loads. No other tabs or writers. A JS
  turn acquires locked before fetch. Dismissal can precede any continuation.
  The user may stop or manually retry with unchanged name, parent and canvas.
  draft names the ID allocated lazily on submit. Only a confirmed save starts
  the next draft, with a new name. Edits during retries are out of scope.
  Seed key 1 represents an older snapshot. Key 2 can already belong to a
  different request to test API conflicts. Zero denotes no parent or no key.
  Assume parsed inputs, stable active canvas, valid IDs, fresh UUIDs for
  branches and successful graph copying. Graph, selection and viewport are
  one value. No assets, execution, DOM scheduling or workspace autosave.

  One synchronous Node handler, no await between lookup and SQLite INSERT.
  No handler can intervene. The primary key excludes duplicate rows and
  metadata and canvas commit in one statement. Process crashes preserve
  committed rows. A crash before reply discards the unsent response.
  No power loss, storage corruption, leases or application timer. Fetch may
  reject before delivery or lose the response. One extra POST can arrive
  in any order, even after a retry. Duplicate reads have no effect.
  Progress assumes eventual delivery or rejection, restart and JS callbacks.
  User actions, rejection, duplication and crashes have no fairness.
*)
EXTENDS Naturals, Sequences, FiniteSets
CONSTANTS Calls, Seed, Faults
VARIABLES pc, key, reply, body, locked, dismissed, draft, shown, error,
          active, canvases, server, extra, repeated, rows, writes, started, finished

request == <<pc, key, reply, body>>
dialog == <<locked, dismissed, draft, shown, error>>
workspace == <<active, canvases>>
network == <<extra, repeated>>
store == <<rows, writes>>
counts == <<started, finished>>
vars == <<request, dialog, workspace, server, network, store, counts>>

Keys == 1..(Calls + 2)
Parent == IF Seed \in {"child", "orphan"} THEN 1 ELSE 0
Input(k) == [name |-> k, parent |-> Parent, canvas |-> "now"]
Empty == [name |-> 0, parent |-> 0, canvas |-> "none"]
Initial(k) ==
  CASE k = 1 /\ Seed \in {"child", "parent"} -> [name |-> 1, parent |-> 0, canvas |-> "then"]
    [] k = 2 /\ Seed = "name" -> [Input(k) EXCEPT !.name = 1]
    [] k = 2 /\ Seed = "canvas" -> [Input(k) EXCEPT !.canvas = "then"]
    [] k = 2 /\ Seed = "parent" -> [Input(k) EXCEPT !.parent = 1]
    [] OTHER -> Empty
Listed == {k \in Keys : Initial(k) # Empty}
Original == [id |-> "original", content |-> "now", versionId |-> Parent]
Open == ~dismissed /\ active = "original"
Success == {"saved", "replay"}
Failures == {"conflict", "missing", "lost"}
Available == server # "down" /\ pc # "respond"

Init ==
  /\ pc = "idle" /\ key = 0 /\ reply = "none" /\ body = "none"
  /\ locked = FALSE /\ dismissed = FALSE /\ error = FALSE
  /\ draft = 2 /\ shown = Listed
  /\ active = "original" /\ canvases = <<Original>>
  /\ server = "up" /\ extra = 0 /\ repeated = FALSE
  /\ rows = [k \in Keys |-> Initial(k)] /\ writes = <<>>
  /\ started = 0 /\ finished = 0

\* Zero is the save button. A version in the index can be opened by ID.
Begin(k) ==
  /\ Open /\ ~locked /\ started < Calls
  /\ k = 0 \/ k \in shown
  /\ locked' = TRUE /\ started' = started + 1 /\ error' = FALSE
  /\ pc' = IF k = 0 THEN "post" ELSE "get"
  /\ key' = IF k = 0 THEN draft ELSE k
  /\ reply' = "none" /\ body' = "none"
  /\ UNCHANGED <<finished, dismissed, draft, shown, workspace, server, network, store>>

Answer(k) ==
  IF rows[k] # Empty THEN
    IF rows[k] = Input(k) THEN "replay" ELSE "conflict"
  ELSE IF Parent # 0 /\ rows[Parent] = Empty THEN "missing" ELSE "saved"

\* writes records each INSERT independently of the response and current row.
Save(k) ==
  IF Answer(k) = "saved"
  THEN /\ rows' = [rows EXCEPT ![k] = Input(k)]
       /\ writes' = Append(writes, k)
  ELSE UNCHANGED store

Serve ==
  /\ Available /\ pc \in {"post", "get"}
  /\ pc' = "respond"
  /\ IF pc = "post"
     THEN /\ Save(key) /\ reply' = Answer(key) /\ UNCHANGED body
     ELSE /\ reply' = IF rows[key] = Empty THEN "missing" ELSE "loaded"
          /\ body' = rows[key].canvas /\ UNCHANGED store
  /\ UNCHANGED <<key, dialog, workspace, server, network, counts>>

Send ==
  /\ pc = "respond" /\ pc' = "ready"
  /\ UNCHANGED <<key, reply, body, dialog, workspace, server, network, store, counts>>

Lose ==
  /\ "loss" \in Faults /\ pc \in {"post", "get", "ready"} /\ reply # "lost"
  /\ pc' = "ready" /\ reply' = "lost" /\ body' = "none"
  /\ UNCHANGED <<key, dialog, workspace, server, network, store, counts>>

Duplicate ==
  /\ "duplicate" \in Faults /\ pc = "post" /\ ~repeated
  /\ extra' = key /\ repeated' = TRUE
  /\ UNCHANGED <<request, dialog, workspace, server, store, counts>>

DeliverCopy ==
  /\ Available /\ extra # 0 /\ Save(extra) /\ extra' = 0
  /\ UNCHANGED <<request, dialog, workspace, server, repeated, counts>>

Crash ==
  /\ "crash" \in Faults /\ server = "up" /\ server' = "down"
  /\ IF pc = "respond"
     THEN /\ pc' = "ready" /\ reply' = "lost" /\ body' = "none"
     ELSE UNCHANGED <<pc, reply, body>>
  /\ UNCHANGED <<key, dialog, workspace, network, store, counts>>

Restart ==
  /\ server = "down" /\ server' = "restarted"
  /\ UNCHANGED <<request, dialog, workspace, network, store, counts>>

Dismiss ==
  /\ Open /\ dismissed' = TRUE
  /\ UNCHANGED <<request, locked, draft, shown, error, workspace, server, network, store, counts>>

\* One JS continuation runs accept or catch, then unlocks in finally.
Finish ==
  /\ pc = "ready" /\ pc' = "idle"
  /\ locked' = FALSE /\ finished' = finished + 1
  /\ error' = (Open /\ reply \in Failures)
  /\ IF Open /\ reply \in Success
     THEN /\ shown' = shown \cup {key} /\ draft' = draft + 1
     ELSE UNCHANGED <<shown, draft>>
  /\ IF Open /\ reply = "loaded"
     THEN /\ canvases' = Append(canvases, [id |-> "new", content |-> body, versionId |-> key])
          /\ active' = "new"
     ELSE UNCHANGED workspace
  /\ UNCHANGED <<key, reply, body, dismissed, server, network, store, started>>

Idle == pc = "idle" /\ Available /\ extra = 0 /\ UNCHANGED vars
Next == \/ \E k \in 0..(Calls + 2) : Begin(k)
        \/ Serve \/ Send \/ Lose \/ Duplicate \/ DeliverCopy
        \/ Crash \/ Restart \/ Dismiss \/ Finish \/ Idle

Spec == /\ Init /\ [][Next]_vars
        /\ WF_vars(Serve) /\ WF_vars(Send) /\ WF_vars(Finish)
        /\ WF_vars(Restart) /\ WF_vars(DeliverCopy)

Contents == {"now", "then"}
CanvasIds == {"original", "new"}
Ids == Keys \cup {0}
TypeOK ==
  /\ pc \in {"idle", "post", "get", "respond", "ready"} /\ key \in Ids
  /\ reply \in Success \cup Failures \cup {"none", "loaded"}
  /\ body \in Contents \cup {"none"} /\ (reply = "loaded" => body \in Contents)
  /\ locked \in BOOLEAN /\ dismissed \in BOOLEAN /\ error \in BOOLEAN
  /\ draft \in Keys /\ shown \subseteq Keys /\ active \in CanvasIds
  /\ canvases \in Seq([id : CanvasIds, content : Contents, versionId : Ids])
  /\ server \in {"up", "down", "restarted"} /\ extra \in Ids /\ repeated \in BOOLEAN
  /\ rows \in [Keys -> [name : Ids, parent : Ids, canvas : Contents \cup {"none"}]]
  /\ writes \in Seq(Keys) /\ started \in 0..Calls /\ finished \in 0..Calls

Exclusive == locked = (pc # "idle") /\ started = finished + (IF locked THEN 1 ELSE 0)
Inserted == {writes[i] : i \in 1..Len(writes)}
Immutable ==
  /\ Cardinality(Inserted) = Len(writes) /\ Inserted \cap Listed = {}
  /\ \A k \in Keys : rows[k] = IF k \in Inserted THEN Input(k) ELSE Initial(k)
  /\ \A k \in Inserted : rows[k].parent # 0 => rows[rows[k].parent] # Empty

Confirmed ==
  /\ reply \in Success => rows[key] = Input(key)
  /\ reply = "conflict" => rows[key] # Empty /\ rows[key] # Input(key)
  /\ reply = "missing" => rows[key] = Empty /\ Parent # 0 /\ rows[Parent] = Empty
  /\ reply = "loaded" => key \in shown /\ body = rows[key].canvas
  /\ pc = "idle" /\ ~dismissed => error = (reply \in Failures)
  /\ pc = "idle" /\ ~dismissed /\ reply \in Success => key \in shown
  /\ shown \subseteq Listed \cup Inserted
RetryKey == /\ draft = 2 + Cardinality(shown \ Listed)
            /\ pc = "post" => key = draft

FreshBranch ==
  IF pc = "idle" /\ reply = "loaded" /\ ~dismissed
  THEN /\ active = "new"
       /\ canvases = <<Original, [id |-> "new", content |-> rows[key].canvas, versionId |-> key]>>
  ELSE active = "original" /\ canvases = <<Original>>
Returns == locked ~> ~locked

Replayed == pc = "idle" /\ reply = "replay" /\ key \in shown /\ started = 2
Conflicted == error /\ reply = "conflict"
Orphan == error /\ reply = "missing"
LateRead == pc = "idle" /\ dismissed /\ reply = "loaded"
Branched == active = "new" /\ key = 1
AfterCommit == server = "down" /\ reply = "lost" /\ key \in Inserted
Delayed == extra # 0 /\ extra \in shown /\ pc = "post" /\ key # extra
====
