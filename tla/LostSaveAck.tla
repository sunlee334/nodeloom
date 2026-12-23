---- MODULE LostSaveAck ----
(*
  Source read at 79d34f23b52788839783c7948618f02dcaefb838 plus local changes.
  src/api.ts:9-16,174-190 observe, save, writer, sequence
  src/http.ts:4-43 request, ApiError and json
  src/app/workspace.ts:67-96,112-122 change, flush, dirty, sending, timer
  server/app.ts:135-176 PUT /api/workspace
  server/storage/documents.ts:49-92 save, write, last, followsLostReply
  server/storage/transaction.ts:3-13 atomic

  Ordinary saves only. Imports have no writer receipt and use CanvasCommit.
  One tab starts with a valid document at revision 1. Distinct edits are
  immutable. One PUT at a time, with increasing sequence numbers. A second
  tab may commit once against the current revision. It never shares the
  first tab's writer ID. BEGIN IMMEDIATE serializes the check of the head,
  receipt, and updates to the document. Commits survive lost replies.
  Successful responses carry the revision at commit. Cursor stays valid.
  No run patches, page reload, storage failures, timeouts or counter overflow.
  At most one successful response can be lost. A rejection is delivered.
  User actions are optional. Runnable timers, PUTs and replies settle.
  An edit may trigger a send in the drain loop and have a pending timer.
  Allow legacy clients to retry after conflict. SaveConflict checks the current UI.
*)
EXTENDS Naturals
CONSTANTS Edits, Clicks, LoseAt, Rival
VARIABLES latest, dirty, timer, display, known, ack, clicks,
          pc, snapshot, base, serial, lost, saved, version, last, foreign

ui == <<latest, dirty, timer, display, known, ack, clicks>>
flight == <<pc, snapshot, base>>
storage == <<saved, version, last, foreign>>
vars == <<ui, flight, serial, lost, storage>>

Init ==
  /\ latest = 0 /\ dirty = 0 /\ timer = FALSE /\ display = "saved"
  /\ known = 1 /\ ack = 0 /\ clicks = 0
  /\ pc = "idle" /\ snapshot = 0 /\ base = 0 /\ serial = 0 /\ lost = FALSE
  /\ saved = 0 /\ version = 1 /\ foreign = FALSE
  /\ last = [writer |-> 0, seq |-> 0, rev |-> 0]

Edit ==
  /\ latest < Edits
  /\ latest' = latest + 1 /\ dirty' = latest'
  /\ timer' = TRUE /\ display' = "saving"
  /\ UNCHANGED <<known, ack, clicks, flight, serial, lost, storage>>

Send(value, rev) ==
  /\ pc' = "put" /\ snapshot' = value /\ base' = rev /\ serial' = serial + 1

Free ==
  /\ pc' = "idle" /\ snapshot' = 0 /\ base' = 0 /\ UNCHANGED serial

Timer ==
  /\ timer /\ timer' = FALSE
  /\ IF pc = "idle" /\ dirty # 0 THEN Send(dirty, known) ELSE UNCHANGED <<flight, serial>>
  /\ UNCHANGED <<latest, dirty, display, known, ack, clicks, lost, storage>>

Retry ==
  /\ pc = "idle" /\ display = "failed" /\ dirty # 0 /\ clicks < Clicks
  /\ clicks' = clicks + 1 /\ Send(dirty, known)
  /\ UNCHANGED <<latest, dirty, timer, display, known, ack, lost, storage>>

OtherTab ==
  /\ Rival /\ ~foreign /\ foreign' = TRUE
  /\ saved' = 0 /\ version' = version + 1
  /\ last' = [writer |-> 2, seq |-> 1, rev |-> version]
  /\ UNCHANGED <<ui, flight, serial, lost>>

Allowed(writer, seq, rev) ==
  \/ rev = version
  \/ /\ last.writer = writer /\ last.rev = rev /\ last.seq < seq

Commit ==
  /\ pc = "put" /\ Allowed(1, serial, base)
  /\ saved' = snapshot /\ version' = version + 1
  /\ last' = [writer |-> 1, seq |-> serial, rev |-> base]
  /\ pc' = "ok"
  /\ UNCHANGED <<ui, snapshot, base, serial, foreign, lost>>

Conflict ==
  /\ pc = "put" /\ ~Allowed(1, serial, base)
  /\ pc' = "conflict"
  /\ UNCHANGED <<ui, snapshot, base, storage, serial, lost>>

LoseAck ==
  /\ pc = "ok" /\ ~lost /\ snapshot \in LoseAt
  /\ pc' = "truncated" /\ lost' = TRUE
  /\ UNCHANGED <<ui, snapshot, base, serial, storage>>

Success ==
  /\ pc = "ok"
  /\ known' = IF foreign THEN version - 1 ELSE version
  /\ ack' = snapshot
  /\ dirty' = IF dirty = snapshot THEN 0 ELSE dirty
  /\ display' = IF dirty' = 0 THEN "saved" ELSE display
  /\ IF dirty' = 0 THEN Free ELSE Send(dirty', known')
  /\ UNCHANGED <<latest, timer, clicks, lost, storage>>

Failure ==
  /\ pc \in {"truncated", "conflict"}
  /\ display' = "failed" /\ Free
  /\ UNCHANGED <<latest, dirty, timer, known, ack, clicks, lost, storage>>

Idle == pc = "idle" /\ ~timer /\ UNCHANGED vars
Next == Edit \/ Timer \/ Retry \/ Commit \/ Conflict \/ OtherTab \/ LoseAck \/ Success \/ Failure \/ Idle
Spec == /\ Init /\ [][Next]_vars
        /\ WF_vars(Timer) /\ WF_vars(Commit) /\ WF_vars(Conflict)
        /\ WF_vars(Success) /\ WF_vars(Failure)

TypeOK == /\ latest \in 0..Edits /\ dirty \in 0..latest /\ ack \in 0..latest
          /\ timer \in BOOLEAN /\ lost \in BOOLEAN /\ clicks \in 0..Clicks
          /\ serial \in 0..(2 * Edits + Clicks)
          /\ snapshot \in 0..latest /\ base \in 0..(Edits + Clicks + 2)
          /\ pc \in {"idle", "put", "ok", "conflict", "truncated"}
          /\ display \in {"saving", "saved", "failed"}
          /\ known \in 1..version /\ version \in 1..(Edits + Clicks + 2)
          /\ saved \in 0..latest
OwnsPut == (pc = "idle") = (snapshot = 0 /\ base = 0)
KeepDirty == dirty = (IF latest = ack THEN 0 ELSE latest)
SavedIsDurable == ~foreign => ack <= saved /\ (display = "saved" => saved = latest)
Fenced == foreign => saved = 0 /\ known < version
RejectReplay == last.writer = 1 => ~Allowed(1, last.seq, last.rev)
RejectOldBase == last.writer = 1 /\ last.rev > 1 => ~Allowed(1, last.seq + 1, last.rev - 1)
Returns == (pc # "idle") ~> (pc = "idle")
AfterRetry == lost /\ clicks > 0 /\ latest = Edits /\ saved < latest
              /\ snapshot = latest /\ pc = "put"
PersistsAfterRetry == AfterRetry ~> (saved = Edits /\ ack = Edits)

Overlap == pc = "put" /\ latest > snapshot
Drain == pc = "put" /\ ack > 0 /\ snapshot = latest
ReplyMissing == pc = "truncated" /\ version > known
ConflictSeen == pc = "conflict" /\ lost /\ known < version
RetryReady == pc = "idle" /\ display = "failed" /\ dirty > saved /\ lost
SecondClick == AfterRetry /\ clicks = 2
Recovered == lost /\ ack = Edits /\ latest = Edits /\ known = version
====
