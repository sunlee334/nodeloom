---- MODULE WorkspaceInit ----
(*
   Source read at 34a2b1fd0333845244963451374cf1a61b361544 plus local changes.
   src/api.ts:8-99,139-156 request, hasGraph, getWorkspace, create and save
     2ade9584f50358971170797b0430c4feb788cabd
   src/app/workspace.ts:25-46 load, runtime and workspace
     bcf77bd50f4a824f02d14ec3ca91ea65c25435a0
   server/app.ts:59-75,114-153 createApp, workspace GET and PUT
   server/storage/documents.ts:12-37,49-89 save, head, write, revision
   server/storage/transaction.ts:3-13 atomic
     6fcb1daf2a33d371fce6abcbc72906db5017abfb

   One load per tab. Tab names stand for distinct examples. A GET takes
   a snapshot. An absent row ("null") and an existing SQL NULL ("nullRow")
   both yield JSON null. Bad JSON and structurally invalid documents represent
   failures of the two parser checks. The model assumes their classification,
   successful status, asset and example calls, and well-formed PUT bodies.
   One optional ordinary save can follow a successful load.

   Each initializer checks the head and writes in one SQLite transaction.
   A present head rejects creation with 412. Committed rows survive restart.
   Responses can be lost after commit.
   Fetch rejection covers lost requests and replies. An extra copy of a
   PUT can arrive before the original, with its reply discarded. Duplicate
   GETs have no effect. No application timer, automatic retry, or deletion.
   Progress assumes eventual delivery or rejection, restart and JS callbacks.
*)
EXTENDS Naturals, Sequences
CONSTANTS Tabs, Initial, Faults
VARIABLES pc, body, row, inserts, edited, server, repeated
storage == <<row, inserts, edited>>
vars == <<pc, body, storage, server, repeated>>

Bad == {"unreadable", "invalid"}
Pending == {"get", "parse", "build", "put", "200", "412"}
Terminal == {"loaded", "rejected", "created", "conflict", "lost"}
Online == server # "down"

Init ==
  /\ pc = [t \in Tabs |-> "get"] /\ body = [t \in Tabs |-> "unset"]
  /\ row = Initial /\ inserts = <<>> /\ edited = FALSE
  /\ server = "up" /\ repeated = FALSE

Snapshot == IF row = "nullRow" THEN "null" ELSE row
Read(t) ==
  /\ Online /\ pc[t] = "get"
  /\ \E value \in {Snapshot} \cup (Bad \cap Faults) : body' = [body EXCEPT ![t] = value]
  /\ pc' = [pc EXCEPT ![t] = "parse"]
  /\ UNCHANGED <<storage, server, repeated>>

Advance(t, stage) ==
  /\ pc' = [pc EXCEPT ![t] = stage]
  /\ UNCHANGED <<body, storage, server, repeated>>

Parse(t) ==
  /\ pc[t] = "parse"
  /\ Advance(t, IF body[t] = "null" THEN "build"
                ELSE IF body[t] \in Bad THEN "rejected" ELSE "loaded")

Build(t) == pc[t] = "build" /\ Advance(t, "put")

\* Record each actual insert independently of the HTTP status.
Insert(t) ==
  /\ Online /\ pc[t] = "put"
  /\ IF row = "null"
     THEN /\ row' = t /\ inserts' = Append(inserts, t)
     ELSE UNCHANGED <<row, inserts>>
  /\ UNCHANGED <<body, edited, server>>

Create(t) ==
  /\ Insert(t)
  /\ pc' = [pc EXCEPT ![t] = IF inserts' # inserts THEN "200" ELSE "412"]
  /\ UNCHANGED repeated

Duplicate(t) ==
  /\ "duplicate" \in Faults /\ ~repeated /\ Insert(t)
  /\ repeated' = TRUE /\ UNCHANGED pc

Reply(t) ==
  /\ pc[t] \in {"200", "412"}
  /\ Advance(t, IF pc[t] = "200" THEN "created" ELSE "conflict")

Lose(t) ==
  /\ "loss" \in Faults /\ pc[t] \in {"get", "parse", "put", "200", "412"}
  /\ Advance(t, "lost")

Edit ==
  /\ Online /\ ~edited /\ \E t \in Tabs : pc[t] \in {"loaded", "created"}
  /\ row' = "edited" /\ edited' = TRUE
  /\ UNCHANGED <<pc, body, inserts, server, repeated>>

Crash == /\ "crash" \in Faults /\ server = "up" /\ server' = "down"
         /\ UNCHANGED <<pc, body, storage, repeated>>
Restart == /\ server = "down" /\ server' = "restarted"
           /\ UNCHANGED <<pc, body, storage, repeated>>

Finished == \A t \in Tabs : pc[t] \in Terminal
Done == Finished /\ Online /\ UNCHANGED vars
Next == \/ \E t \in Tabs : Read(t) \/ Parse(t) \/ Build(t) \/ Create(t)
                           \/ Reply(t) \/ Duplicate(t) \/ Lose(t)
        \/ Edit \/ Crash \/ Restart \/ Done
Spec == /\ Init /\ [][Next]_vars /\ WF_vars(Restart)
        /\ \A t \in Tabs : WF_vars(Read(t)) /\ WF_vars(Parse(t)) /\ WF_vars(Build(t))
                           /\ WF_vars(Create(t)) /\ WF_vars(Reply(t))

Documents == Tabs \cup {"saved", "edited"}
TypeOK == /\ pc \in [Tabs -> Pending \cup Terminal]
          /\ body \in [Tabs -> Documents \cup Bad \cup {"unset", "null"}]
          /\ \A t \in Tabs : pc[t] \notin {"get", "lost"} => body[t] # "unset"
          /\ row \in Documents \cup {"null", "nullRow"} /\ inserts \in Seq(Tabs)
          /\ edited \in BOOLEAN /\ repeated \in BOOLEAN
          /\ server \in {"up", "down", "restarted"}
OnlyNull ==
  \A t \in Tabs :
    /\ pc[t] \in {"build", "put", "200", "412", "created", "conflict"} => body[t] = "null"
    /\ pc[t] = "loaded" => body[t] \in Documents
    /\ pc[t] = "rejected" => body[t] \in Bad
Preserved ==
  /\ Len(inserts) <= (IF Initial = "null" THEN 1 ELSE 0)
  /\ row = IF edited THEN "edited" ELSE IF inserts = <<>> THEN Initial ELSE Head(inserts)
Confirmed ==
  \A t \in Tabs :
    /\ pc[t] \in {"created", "200"} => inserts = <<t>>
    /\ pc[t] \in {"conflict", "412"} => row # "null" /\ (repeated \/ inserts # <<t>>)
Settles == <>Finished

Seen(stage) == \E t \in Tabs : pc[t] = stage
Unreadable == \E t \in Tabs : body[t] = "unreadable" /\ pc[t] = "rejected"
Invalid == \E t \in Tabs : body[t] = "invalid" /\ pc[t] = "rejected"
Existing == Seen("loaded") /\ row = "saved"
NullRow == Seen("conflict") /\ row = "nullRow"
Initialized == Seen("created")
Racing == \A t \in Tabs : pc[t] = "put"
Stale == edited /\ Seen("put")
Replayed == repeated /\ Seen("conflict")
LostReply == Seen("lost") /\ inserts # <<>>
Interrupted == server = "down" /\ inserts # <<>> /\ Seen("200")
====
