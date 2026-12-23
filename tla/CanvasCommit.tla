---- MODULE CanvasCommit ----
(*
  Source read at 79d34f23b52788839783c7948618f02dcaefb838 plus local changes.
  src/app/App.tsx:173-199,494-548 transferCanvas, close, fileRequest, committing
  src/app/workspace.ts:63-121,172-201 saveCopy, change, flush, sending, dirty, latest, undo
  src/api.ts:14-16,100-113,140-190 prepareCanvas, discardCanvas, saveCopy, save, observe
  src/http.ts:4-43 request, ApiError and json
  server/storage/portableCanvas.ts:179-199,245-256,259-283,298-341 installCanvasFiles,
    temporary, pending, take, discard, cleanup, timer, takeImport, check, release
  server/storage/assets.ts:19-27,89-175 prepareRestore, register, publish, linkImage, linkBatch
  server/app.ts:104-120,135-176 PUT /api/workspace, ticket, staged
  server/storage/documents.ts:49-90 save, write, register, receipt
  server/storage/transaction.ts:3-13 atomic

  One import in a live tab at revision 1. A fresh canvas ID names one ticket.
  PortableCanvas checks archive validation and per-image publication. Here
  Images counts new rows with distinct hashes. Each gets an original and a
  thumbnail. Assume immutable valid files on EEXIST and durable SQLite commits
  on process restart. BEGIN IMMEDIATE excludes all other writers from the
  revision and merged-size checks through document writes, asset and index
  inserts, links and COMMIT or ROLLBACK. The synchronous JS handler takes the
  ticket, writes the transaction, sends success and starts cleanup in one
  turn. lock excludes local callbacks during the sync links. A process crash
  can interrupt them. prior includes paths from uploads that committed before
  the lock. A link failure removes only this batch's created paths, in order.
  Unlink failure, a crash or failed COMMIT can leave physical files.
  Orphaned temp directories model crashes and failed cleanup. The client
  can see success before cleanup. No deliberate deletion after commit.
  Workspace sizes, copy equality, archive validity, cursor validity and
  publication failures are predicates without byte arithmetic, feed contents
  or image data. FaultAt selects a failure site. The unlink case also fails
  a link to exercise the error handler.
  Each initial state picks one scenario from Cases for pairwise fault tests.

  Each original-canvas edit has a fresh identity. An ordinary save may already
  be in flight when prepare returns. Auto models the drain loop and one later
  save of dirty work, without manual retries. A later ordinary request from
  this writer has a higher sequence. Receipt is the reusable base for this
  writer, 0 for none. An import never issues that receipt. Only a valid reply
  advances known. WorkspaceSave, SaveConflict and LostSaveAck cover ordinary
  saves in more detail. A JS turn runs to its next await. Close can switch the
  source and install another request whose own processing is out of scope.

  One fetch settles once. Replays are additional deliveries of the same PUT,
  each with its own handler. Only the first request's response goes to the UI.
  A repeated POST would get an independent ID, and a repeated DELETE after
  take is a no-op. Loss can drop a request or reject a fetch at any point,
  including before a delayed commit or after it. No application timeout or
  automatic import retry. Expiry abstracts the 120 s timer with arbitrary
  delivery order, including during slow saves. No fairness for user actions,
  loss, replays, a rival or a crash. Continuously enabled service, restart,
  cleanup, promise and timer steps eventually run. No browser or power loss.
*)
EXTENDS Naturals

CONSTANTS Images, Edits, Replays, FaultAt, Cases
VARIABLES phase, owner, stopped, replaced, locked, lost, undo,
          latest, dirty, edits, ack, known, auto, snapshot,
          post, stage, discard, expired, claims, server,
          linked, disk, created, lock, prior,
          put, base, submitted, checked, fault, badLink, flags,
          version, receipt, saved, rows, commits, rival

dialog == <<phase, owner, stopped, replaced, locked, lost, undo>>
local == <<latest, dirty, edits, ack, known, auto, snapshot>>
files == <<linked, disk, created, lock>>
ticket == <<post, stage, discard, expired, claims, files, server>>
inputs == <<fault, badLink, flags, prior>>
request == <<put, base, submitted, checked, inputs>>
db == <<version, receipt, saved, rows, commits, rival>>
vars == <<dialog, local, ticket, request, db>>

Attempts == 1..(Replays + 1)
Doc(n, copy) == [edit |-> n, copy |-> copy]
Empty == Doc(0, FALSE)
AutoBusy == auto \in {"sent", "ok", "failed"}
Aborted == stopped # "none"
BeforePut == phase \in {"prepare", "flush"}
Waiting == BeforePut \/ phase = "put"
Responded == {"ok", "invalid", "conflict", "tooBig", "failed", "lost"}
Files == 2 * Images
Paths == 1..Files
Releasing == {"reply", "reject", "stale", "oversize"}
Holding == Releasing \cup {"link", "unlink", "commit"}
Success == put[1] \in {"reply", "ok"}
Online == server # "down" /\ lock = 0

Init ==
  /\ phase = "prepare" /\ owner = "mine" /\ stopped = "none" /\ replaced = FALSE /\ locked = FALSE
  /\ lost = "none" /\ undo = TRUE
  /\ latest = Empty /\ dirty = Empty /\ edits = 0 /\ ack = 0
  /\ known = 1 /\ auto = "idle" /\ snapshot = Empty
  /\ post = "sent" /\ stage = "none" /\ discard = "none"
  /\ expired = FALSE /\ claims = 0 /\ linked = 0 /\ lock = 0 /\ server = "up"
  /\ put = [i \in Attempts |-> "none"] /\ base = 0 /\ submitted = 0 /\ checked = 0
  /\ fault \in FaultAt \cup {"none"} /\ flags \in Cases
  /\ prior \in SUBSET Paths /\ disk = prior /\ created = {}
  /\ badLink \in IF fault \in {"link", "unlink"} THEN Paths \ prior ELSE {0}
  /\ version = 1 /\ receipt = 0 /\ saved = Empty /\ rows = 0 /\ commits = 0 /\ rival = FALSE

\* A response can race abort or expiry after the server has retained the directory.
ReceivePost ==
  /\ Online /\ post = "sent"
  /\ post' = "validating" /\ stage' = "preparing"
  /\ UNCHANGED <<dialog, local, discard, expired, claims, files, server, request, db>>

Prepare ==
  /\ post = "validating"
  /\ post' \in IF fault = "prepare" THEN {"failed"}
             ELSE IF Aborted \/ lost = "post" THEN {"ready", "failed"} ELSE {"ready"}
  /\ stage' = IF post' = "ready" THEN "pending" ELSE "discard"
  /\ UNCHANGED <<dialog, local, discard, expired, claims, files, server, request, db>>

Close ==
  /\ "close" \in flags /\ Waiting /\ ~locked /\ ~Aborted
  /\ stopped' = phase /\ owner' = "none"
  /\ UNCHANGED <<phase, replaced, locked, lost, undo, local, ticket, request, db>>

Replace ==
  /\ Waiting /\ Aborted /\ ~replaced
  /\ replaced' = TRUE /\ owner' = "other"
  /\ UNCHANGED <<phase, stopped, locked, lost, undo, local, ticket, request, db>>

Edit ==
  /\ Waiting /\ edits < Edits
  /\ edits' = edits + 1 /\ latest' = Doc(edits', FALSE) /\ dirty' = latest'
  /\ UNCHANGED <<dialog, ack, known, auto, snapshot, ticket, request, db>>

Flush ==
  /\ auto = "idle" /\ dirty # Empty /\ ~locked
  /\ auto' = "sent" /\ snapshot' = dirty
  /\ UNCHANGED <<dialog, latest, dirty, edits, ack, known, ticket, request, db>>

AutoWrite ==
  /\ Online /\ auto = "sent"
  /\ IF fault = "flush" \/ (known # version /\ known # receipt)
     THEN /\ auto' = "failed" /\ UNCHANGED db
     ELSE /\ auto' = "ok" /\ saved' = snapshot
          /\ version' = version + 1 /\ receipt' = known
          /\ UNCHANGED <<rows, commits, rival>>
  /\ UNCHANGED <<dialog, latest, dirty, edits, ack, known, snapshot, ticket, request>>

AutoReply ==
  /\ auto \in {"ok", "failed"}
  /\ IF auto = "ok"
     THEN /\ auto' = "idle" /\ ack' = snapshot.edit /\ known' = known + 1
          /\ dirty' = IF dirty = snapshot THEN Empty ELSE dirty
     ELSE /\ auto' = "blocked" /\ UNCHANGED <<ack, known, dirty>>
  /\ UNCHANGED <<dialog, latest, edits, snapshot, ticket, request, db>>

AwaitFlush ==
  /\ phase = "prepare" /\ post = "ready" /\ ~Aborted /\ dirty # Empty
  /\ phase' = "flush"
  /\ UNCHANGED <<owner, stopped, replaced, locked, lost, undo, local, ticket, request, db>>

SendPut ==
  /\ BeforePut /\ post = "ready" /\ ~Aborted
  /\ auto = "idle" /\ dirty = Empty /\ fault # "source"
  /\ phase' = "put" /\ locked' = TRUE
  /\ base' = known /\ checked' = version /\ submitted' = latest.edit /\ put' = [put EXCEPT ![1] = "sent"]
  /\ UNCHANGED <<owner, stopped, replaced, lost, undo, local, ticket, inputs, db>>

End(result, remove) ==
  /\ phase' = result /\ locked' = FALSE
  /\ owner' = IF owner = "mine" THEN "none" ELSE owner
  /\ discard' = IF remove THEN "sent" ELSE "none"
  /\ UNCHANGED <<stopped, replaced>>

StopBeforePut ==
  /\ BeforePut
  /\ IF Aborted THEN phase = "prepare" \/ ~AutoBusy
     ELSE post = "failed" \/ (post = "ready" /\ (auto = "blocked" \/ (fault = "source" /\ dirty = Empty)))
  /\ End(IF Aborted THEN "cancelled" ELSE "error", post = "ready")
  /\ UNCHANGED <<lost, undo, local, post, stage, expired, claims, files, server, request, db>>

\* A failed fetch tells us nothing about a request still on the wire or in SQLite.
LoseReply ==
  /\ "loss" \in flags /\ phase \in {"prepare", "put"} /\ ~Aborted
  /\ lost' = IF phase = "prepare" THEN "post" ELSE IF Success THEN "ack" ELSE "put"
  /\ End("error", phase = "put")
  /\ UNCHANGED <<undo, local, post, stage, expired, claims, files, server, request, db>>

DropPost ==
  /\ "loss" \in flags /\ post = "sent" /\ post' = "failed"
  /\ UNCHANGED <<dialog, local, stage, discard, expired, claims, files, server, request, db>>

DropDelete ==
  /\ "loss" \in flags /\ discard = "sent" /\ discard' = "lost"
  /\ UNCHANGED <<dialog, local, post, stage, expired, claims, files, server, request, db>>

Expire ==
  /\ stage = "pending" /\ ("expiry" \in flags \/ ~Waiting)
  /\ expired' = TRUE /\ stage' = "discard"
  /\ UNCHANGED <<dialog, local, post, discard, claims, files, server, request, db>>

Delete ==
  /\ Online /\ discard = "sent" /\ discard' = "done"
  /\ stage' = IF stage = "pending" THEN "discard" ELSE stage
  /\ UNCHANGED <<dialog, local, post, expired, claims, files, server, request, db>>

Remove ==
  /\ stage = "discard" /\ stage' = IF fault = "cleanup" THEN "orphan" ELSE "gone"
  /\ UNCHANGED <<dialog, local, post, discard, expired, claims, files, server, request, db>>

Move(i, state) == put' = [put EXCEPT ![i] = state]
Replay(i) ==
  /\ put[1] = "sent" /\ put[i] = "none" /\ put[i - 1] # "none"
  /\ Move(i, "sent")
  /\ UNCHANGED <<dialog, local, ticket, base, submitted, checked, inputs, db>>

DropPut(i) ==
  /\ "loss" \in flags /\ put[i] = "sent" /\ Move(i, "lost")
  /\ UNCHANGED <<dialog, local, ticket, base, submitted, checked, inputs, db>>

\* The rival writes against the current head before this import owns SQLite.
Compete ==
  /\ "rival" \in flags /\ Online /\ ~rival /\ ~saved.copy
  /\ rival' = TRUE /\ version' = version + 1 /\ receipt' = 0
  /\ UNCHANGED <<dialog, local, ticket, request, saved, rows, commits>>

\* checked records the revision at send. docs.save reads version in the transaction.
Decision ==
  IF base # version THEN "stale"
  ELSE IF fault = "copy" THEN "reject"
  ELSE IF fault = "merged" THEN "oversize"
  ELSE IF fault \in {"register", "write"} THEN "reject"
  ELSE IF Files = 0 THEN "commit" ELSE "link"

Take(i) ==
  /\ Online /\ put[i] = "sent"
  /\ IF fault = "body" \/ fault = "ticket" \/ stage # "pending"
     THEN /\ Move(i, IF fault = "body" THEN "tooBig" ELSE "invalid")
          /\ UNCHANGED <<stage, claims, lock>>
     ELSE /\ stage' = "claimed" /\ claims' = claims + 1
          /\ Move(i, Decision) /\ lock' = IF Decision \in Releasing THEN 0 ELSE i
  /\ UNCHANGED <<dialog, local, post, discard, expired, linked, disk, created, server, base, submitted, checked, inputs, db>>

Link(i) ==
  /\ put[i] = "link" /\ lock = i
  /\ IF linked + 1 = badLink
     THEN /\ Move(i, "unlink") /\ UNCHANGED <<linked, disk, created>>
     ELSE /\ linked' = linked + 1 /\ disk' = disk \cup {linked'}
          /\ created' = IF linked' \in disk THEN created ELSE created \cup {linked'}
          /\ Move(i, IF linked' = Files THEN "commit" ELSE "link")
  /\ UNCHANGED <<dialog, local, post, stage, discard, expired, claims, lock, server, base, submitted, checked, inputs, db>>

Unlink(i) ==
  /\ put[i] = "unlink" /\ lock = i /\ created # {}
  /\ LET path == CHOOSE p \in created : \A q \in created : p <= q
     IN /\ disk' = disk \ {path} /\ created' = created \ {path}
  /\ UNCHANGED <<dialog, local, post, stage, discard, expired, claims, linked, lock, server, request, db>>

Rollback(i) ==
  /\ put[i] = "unlink" /\ lock = i /\ (created = {} \/ fault = "unlink")
  /\ Move(i, "reject") /\ lock' = 0 /\ created' = {}
  /\ UNCHANGED <<dialog, local, post, stage, discard, expired, claims, linked, disk, server, base, submitted, checked, inputs, db>>

Commit(i) ==
  /\ put[i] = "commit" /\ lock = i /\ lock' = 0 /\ created' = {}
  /\ IF fault = "commit"
     THEN /\ Move(i, "reject") /\ UNCHANGED <<saved, rows, commits, version, receipt>>
     ELSE /\ Move(i, "reply") /\ saved' = Doc(submitted, TRUE) /\ rows' = Images
          /\ commits' = commits + 1 /\ version' = version + 1 /\ receipt' = 0
  /\ UNCHANGED <<dialog, local, post, stage, discard, expired, claims, linked, disk, server,
                 base, submitted, checked, inputs, rival>>

Cleanup(i) ==
  /\ put[i] \in Releasing
  /\ stage' = IF fault = "cleanup" THEN "orphan" ELSE "gone"
  /\ Move(i, IF put[i] = "reply" THEN "ok"
             ELSE IF put[i] = "stale" THEN "conflict"
             ELSE IF put[i] = "oversize" THEN "tooBig" ELSE "failed")
  /\ UNCHANGED <<dialog, local, post, discard, expired, claims, files, server, base, submitted, checked, inputs, db>>

Finish ==
  /\ phase = "put" /\ put[1] \in Responded \cup {"reply"}
  /\ IF Success /\ fault # "ack"
     THEN /\ End("opened", FALSE) /\ undo' = FALSE /\ known' = base + 1
          /\ latest' = Doc(latest.edit, TRUE)
          /\ dirty' = IF dirty = Empty THEN Empty ELSE latest'
          /\ UNCHANGED auto
     ELSE /\ End("error", TRUE) /\ auto' = IF put[1] = "conflict" THEN "blocked" ELSE auto
          /\ UNCHANGED <<undo, known, latest, dirty>>
  /\ UNCHANGED <<lost, edits, ack, snapshot, post, stage, expired, claims, files, server, request, db>>

Crash ==
  /\ "crash" \in flags /\ server = "up" /\ server' = "down"
  /\ post' = IF post = "validating" THEN "failed" ELSE post
  /\ stage' = IF stage \in {"none", "gone"} THEN stage ELSE "orphan"
  /\ lock' = 0 /\ created' = {}
  /\ put' = [i \in Attempts |-> IF put[i] = "reply" THEN "ok"
                                ELSE IF put[i] \in Holding THEN "lost" ELSE put[i]]
  /\ UNCHANGED <<dialog, local, discard, expired, claims, linked, disk, base, submitted, checked, inputs, db>>

Restart ==
  /\ server = "down" /\ server' = "restarted"
  /\ UNCHANGED <<dialog, local, post, stage, discard, expired, claims, files, request, db>>

Quiescent ==
  /\ ~Waiting /\ ~AutoBusy /\ (auto = "blocked" \/ dirty = Empty)
  /\ Online /\ stage \in {"none", "gone", "orphan"} /\ discard # "sent"
  /\ post \in {"ready", "failed"} /\ \A i \in Attempts : put[i] \in Responded \cup {"none"}
Idle == Quiescent /\ UNCHANGED vars

Next ==
  \/ ReceivePost \/ Prepare \/ Close \/ Replace \/ Edit
  \/ Flush \/ AutoWrite \/ AutoReply \/ AwaitFlush \/ SendPut \/ StopBeforePut
  \/ LoseReply \/ DropPost \/ DropDelete \/ Expire \/ Delete \/ Remove
  \/ \E i \in 2..(Replays + 1) : Replay(i)
  \/ \E i \in Attempts : DropPut(i) \/ Take(i) \/ Link(i) \/ Unlink(i) \/ Rollback(i) \/ Commit(i) \/ Cleanup(i)
  \/ Compete \/ Finish \/ Crash \/ Restart \/ Idle

Spec ==
  /\ Init /\ [][Next]_vars
  /\ WF_vars(ReceivePost) /\ WF_vars(Prepare) /\ WF_vars(Expire)
  /\ WF_vars(Flush) /\ WF_vars(AutoWrite) /\ WF_vars(AutoReply)
  /\ WF_vars(AwaitFlush) /\ WF_vars(SendPut) /\ WF_vars(StopBeforePut)
  /\ WF_vars(Delete) /\ WF_vars(Remove) /\ WF_vars(Finish) /\ WF_vars(Restart)
  /\ \A i \in Attempts : WF_vars(Take(i)) /\ WF_vars(Link(i)) /\ WF_vars(Unlink(i))
                        /\ WF_vars(Rollback(i)) /\ WF_vars(Commit(i)) /\ WF_vars(Cleanup(i))

TypeOK ==
  /\ phase \in {"prepare", "flush", "put", "cancelled", "error", "opened"}
  /\ owner \in {"mine", "other", "none"} /\ lost \in {"none", "post", "put", "ack"}
  /\ stopped \in {"none", "prepare", "flush", "put"}
  /\ {replaced, locked, undo, expired, rival} \subseteq BOOLEAN
  /\ edits \in 0..Edits /\ ack \in 0..edits /\ submitted \in 0..edits
  /\ {latest, dirty, snapshot, saved} \subseteq [edit : 0..edits, copy : BOOLEAN]
  /\ auto \in {"idle", "sent", "ok", "failed", "blocked"}
  /\ post \in {"sent", "validating", "ready", "failed"}
  /\ stage \in {"none", "preparing", "pending", "claimed", "discard", "gone", "orphan"}
  /\ discard \in {"none", "sent", "lost", "done"} /\ server \in {"up", "down", "restarted"}
  /\ put \in [Attempts -> Responded \cup Holding \cup {"none", "sent"}]
  /\ fault \in FaultAt \cup {"none"} /\ flags \in Cases
  /\ prior \subseteq Paths /\ disk \subseteq Paths /\ created \subseteq Paths
  /\ badLink \in 0..Files /\ linked \in 0..Files /\ lock \in Attempts \cup {0}
  /\ version \in 1..(Edits + 3) /\ known \in 1..version
  /\ {base, checked, receipt} \subseteq 0..version
  /\ rows \in 0..Images /\ {claims, commits} \subseteq 0..(Replays + 1)

OneOwner ==
  /\ (stage = "claimed") = (\E i \in Attempts : put[i] \in Holding)
  /\ claims <= 1 /\ (expired \/ stage = "pending" => claims = 0)
  /\ stage = "orphan" => server # "up" \/ fault = "cleanup"
  /\ \A i \in Attempts : (lock = i) = (put[i] \in {"link", "unlink", "commit"})

AtomicImport ==
  /\ commits <= 1 /\ saved.copy = (commits = 1)
  /\ rows = (IF saved.copy THEN Images ELSE 0)
  /\ saved.copy => linked = Files /\ saved.edit >= submitted
Authorized ==
  /\ claims > 0 => post = "ready" /\ fault \notin {"ticket", "body"}
  /\ linked > 0 => checked = base /\ ~expired /\ claims = 1
                   /\ fault \notin {"copy", "merged", "register", "write"}
  /\ saved.copy => ~rival /\ ~expired /\ claims = 1 /\ checked = base
                   /\ fault \notin {"copy", "link", "unlink", "commit", "merged", "register", "write"}
  /\ put[1] = "conflict" => linked = 0
PreserveFiles ==
  /\ prior \subseteq disk /\ created \subseteq (disk \ prior)
  /\ saved.copy => disk = Paths
  /\ lock = 0 /\ server = "up" /\ ~saved.copy /\ fault \notin {"commit", "unlink"} => disk = prior
Current ==
  /\ owner = (IF replaced THEN "other" ELSE IF Waiting /\ ~Aborted THEN "mine" ELSE "none")
  /\ Aborted \/ fault = "source" => base = 0 /\ ~latest.copy
  /\ locked = (phase = "put")
Serialized == locked => auto = "idle" /\ submitted = ack
SavedFirst ==
  /\ latest.copy = (phase = "opened") /\ undo = ~latest.copy
  /\ latest.copy => Success /\ saved.copy /\ lost = "none" /\ fault # "ack"
  /\ \A i \in Attempts : put[i] \in {"ok", "reply"} => saved.copy
KeepEdits ==
  /\ latest.edit = edits
  /\ dirty = (IF edits = ack THEN Empty ELSE latest)
  /\ ack <= saved.edit

Settles == <>(Quiescent /\ owner # "mine")
Opens == <>(phase = "opened" \/ Aborted \/ rival \/ expired \/ fault # "none" \/
            server # "up" \/ lost # "none" \/ post = "failed" \/ put[1] \in {"lost", "invalid"})

Staged == post = "ready" /\ stage = "pending" /\ base = 0
Draining == phase = "flush" /\ auto = "sent" /\ edits > snapshot.edit
Superseded == stopped = "flush" /\ phase = "cancelled" /\ replaced /\ discard = "done" /\ snapshot.edit > 0
FlushFailed == phase = "error" /\ auto = "blocked" /\ dirty # Empty /\ base = 0
LateEdit == phase = "opened" /\ auto = "sent" /\ snapshot.copy /\ snapshot.edit > submitted
Expired == expired /\ phase = "error" /\ put[1] = "invalid"
DeleteDuringCleanup == discard = "done" /\ put[1] = "reply" /\ stage = "claimed"
Repeated == put[1] = "invalid" /\ put[2] = "ok" /\ phase = "error"
RejectedBody == put[1] = "tooBig" /\ claims = 0 /\ discard = "done"
RejectedCopy == fault = "copy" /\ claims = 1 /\ stage = "gone" /\ linked = 0 /\ phase = "error"
TooBigAfterMerge == put[1] = "tooBig" /\ claims = 1 /\ phase = "error"
LateConflict == put[1] = "conflict" /\ checked = base /\ phase = "error"
RolledBack == fault = "commit" /\ put[1] = "failed" /\ linked = Files /\ phase = "error"
PartialLinks == fault = "link" /\ prior # {} /\ (1..linked) \ prior # {} /\ phase = "error" /\ disk = prior
LostAck == lost = "ack" /\ saved.copy /\ phase = "error"
StaleAutosave == LostAck /\ auto = "blocked" /\ dirty # Empty
Restarted == server = "restarted" /\ stage = "orphan" /\ linked > 0 /\ ~saved.copy /\ phase = "error"
====
