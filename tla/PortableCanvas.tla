---- MODULE PortableCanvas ----
(*
  Source read at 3f069295a1a8b186b5e30b3f5d2dde70f2d59f1a plus local changes.
  server/storage/portableCanvas.ts:201-257,298-324 importCanvas, assets, originals.
  server/storage/assets.ts:89-135,157-174 stageImage, prepareRestore, publish,
  linkBatch, registerOnly, files, prior, saved.
  server/storage/transaction.ts:3-12 atomic. BEGIN IMMEDIATE excludes all other
  SQLite writers through INSERT OR IGNORE, reread of every ID and COMMIT or
  ROLLBACK. A rival may win at any await before that transaction.
  This model covers archive validation and the standalone POST without
  X-Canvas-Import. The one-fetch client represents the earlier importCanvas
  and transferCanvas callers at the source commit. CanvasCommit covers the
  current prepareCanvas, workspace PUT, file ownership, cleanup and dialog.

  One import from canvas 1. Keys represent requested IDs with distinct hashes.
  prior and rows contain IDs with matching originals. rival owns a different
  hash at one key. bad = 0 means a bad manifest, 1..Images a failed read or
  digest, Images + 1 valid. Link counts originals ready for publication.
  The model allows rivals until Commit. linkBatch now runs synchronously
  inside the transaction, so this permits extra races before publication.
  Assume complete immutable originals after linking, valid
  prior data, unique new canvas IDs, correct decoding and graph validation.
  Excludes duplicate hashes, physical rollback and the workspace save.

  One fetch settles once. No retries, clock, leases or duplicate callbacks.
  Loss covers a network failure while the server may still commit, including
  a lost post-commit reply. A pre-commit crash loses staging and rolls back.
  User actions need no fairness. Server steps and fetch settlement are weakly
  fair, assuming local I/O and callbacks eventually return. A JS turn cannot
  be interrupted between checking the signal and appending the canvas.
  owner is the current request handle, 0 for none, 1 for this request, 2 for
  a replacement whose own completion is outside this call. docs holds edit
  revisions, including changes received while waiting. Closing the dialog
  cancels the UI only.
*)
EXTENDS Naturals, Sequences

CONSTANTS Images, Flags
VARIABLES prior, bad, pc, checked, linked, rows, rival, lostAt,
          state, closed, replaced, owner, active, docs, edits

Keys == 1..Images
inputs == <<prior, bad>>
server == <<pc, checked, linked, rows, rival>>
dialog == <<state, closed, replaced, owner>>
workspace == <<active, docs, edits>>
vars == <<inputs, server, lostAt, dialog, workspace>>
Finished == pc \in {"ok", "failed", "crash"}
Waiting == state = "waiting"
Lost == lostAt # "none"
Phases == {"sent", "read", "link", "commit", "ok", "failed", "crash"}

Init ==
  /\ prior \in SUBSET Keys
  /\ bad \in IF "bad" \in Flags THEN 0..Images ELSE {Images + 1}
  /\ pc = "sent" /\ checked = 0 /\ linked = 0 /\ rows = prior /\ rival = 0
  /\ lostAt = "none" /\ state = "waiting" /\ closed = FALSE /\ replaced = FALSE
  /\ owner = 1 /\ active = 1 /\ docs = <<0, 0>> /\ edits = 0

Receive ==
  /\ pc = "sent"
  /\ pc' = IF bad = 0 THEN "failed" ELSE IF Images = 0 THEN "commit" ELSE "read"
  /\ UNCHANGED <<inputs, checked, linked, rows, rival, lostAt, dialog, workspace>>

Read ==
  /\ pc = "read"
  /\ IF checked + 1 \in {bad, rival}
     THEN /\ pc' = "failed" /\ UNCHANGED checked
     ELSE /\ checked' = checked + 1
          /\ pc' = IF checked' = Images THEN "link" ELSE "read"
  /\ UNCHANGED <<inputs, linked, rows, rival, lostAt, dialog, workspace>>

Link ==
  /\ pc = "link"
  /\ linked' = linked + 1
  /\ pc' = IF linked' = Images THEN "commit" ELSE "link"
  /\ UNCHANGED <<inputs, checked, rows, rival, lostAt, dialog, workspace>>

Compete ==
  /\ "race" \in Flags /\ ~Finished /\ rival = 0
  /\ rival' \in Keys \ rows
  /\ UNCHANGED <<inputs, pc, checked, linked, rows, lostAt, dialog, workspace>>

Commit ==
  /\ pc = "commit"
  /\ IF rival # 0
     THEN /\ pc' = "failed" /\ UNCHANGED rows
     ELSE /\ pc' = "ok" /\ rows' = Keys
  /\ UNCHANGED <<inputs, checked, linked, rival, lostAt, dialog, workspace>>

\* A failed write or rollback exposes no new database rows.
Fail ==
  /\ "fault" \in Flags /\ pc \in {"link", "commit"}
  /\ pc' = "failed"
  /\ UNCHANGED <<inputs, checked, linked, rows, rival, lostAt, dialog, workspace>>

Crash ==
  /\ "fault" \in Flags /\ ~Finished
  /\ pc' = "crash" /\ checked' = 0
  /\ UNCHANGED <<inputs, linked, rows, rival, lostAt, dialog, workspace>>

Loss ==
  /\ "loss" \in Flags /\ Waiting /\ ~Lost /\ lostAt' = pc
  /\ UNCHANGED <<inputs, server, dialog, workspace>>

Close ==
  /\ "close" \in Flags /\ Waiting /\ ~closed
  /\ closed' = TRUE /\ owner' = 0 /\ active' \in {1, 2}
  /\ UNCHANGED <<inputs, server, lostAt, state, replaced, docs, edits>>

Reopen ==
  /\ Waiting /\ closed /\ ~replaced
  /\ replaced' = TRUE /\ owner' = 2
  /\ UNCHANGED <<inputs, server, lostAt, state, closed, workspace>>

Edit ==
  /\ "edit" \in Flags /\ Waiting /\ edits < 2
  /\ edits' = edits + 1 /\ docs' = [docs EXCEPT ![1] = edits']
  /\ UNCHANGED <<inputs, server, lostAt, dialog, active>>

Settle ==
  /\ Waiting /\ (Finished \/ Lost \/ closed)
  /\ state' = IF closed \/ active # 1 THEN "ignored"
              ELSE IF pc = "ok" /\ ~Lost THEN "opened" ELSE "error"
  /\ owner' = IF owner = 1 THEN 0 ELSE owner
  /\ IF state' = "opened"
     THEN /\ docs' = Append(docs, 0) /\ active' = 3
     ELSE UNCHANGED <<docs, active>>
  /\ UNCHANGED <<inputs, server, lostAt, closed, replaced, edits>>

Idle == Finished /\ ~Waiting /\ UNCHANGED vars

Next == Receive \/ Read \/ Link \/ Compete \/ Commit \/ Fail \/ Crash \/ Loss
        \/ Close \/ Reopen \/ Edit \/ Settle \/ Idle
Spec == /\ Init /\ [][Next]_vars
        /\ WF_vars(Receive) /\ WF_vars(Read) /\ WF_vars(Link)
        /\ WF_vars(Commit) /\ WF_vars(Settle)

TypeOK ==
  /\ prior \subseteq Keys /\ rows \subseteq Keys /\ bad \in 0..(Images + 1)
  /\ pc \in Phases
  /\ checked \in 0..Images /\ linked \in 0..Images /\ rival \in 0..Images
  /\ state \in {"waiting", "opened", "ignored", "error"}
  /\ closed \in BOOLEAN /\ replaced \in BOOLEAN /\ lostAt \in Phases \cup {"none"}
  /\ owner \in 0..2 /\ active \in 1..3 /\ edits \in 0..2 /\ docs \in Seq(0..2)

AtomicBatch == rows = (IF pc = "ok" THEN Keys ELSE prior)
NoCollision == rival # 0 => rival \notin rows /\ pc # "ok"
OriginalsReady ==
  /\ pc = "ok" => bad > Images /\ checked = Images /\ linked = Images
  /\ state = "opened" => pc = "ok" /\ rows = Keys /\ ~Lost
CurrentDialog ==
  /\ ~Waiting => (closed = (state = "ignored"))
  /\ owner = (IF replaced THEN 2 ELSE IF Waiting /\ ~closed THEN 1 ELSE 0)
Preserved ==
  /\ docs = (IF state = "opened" THEN <<edits, 0, 0>> ELSE <<edits, 0>>)
  /\ (active = 3) = (state = "opened")
Settles == <>(Finished /\ ~Waiting /\ owner # 1)
Opens == <>(closed \/ Lost \/ state = "opened" \/ pc \in {"failed", "crash"})

Opened == state = "opened" /\ edits = 2
Rejected == state = "error" /\ bad = 2 /\ checked = 1
RolledBack == state = "error" /\ pc = "failed" /\ linked = Images /\ prior = {}
Conflict == pc = "failed" /\ linked = Images /\ rival = Images
Obsolete == replaced /\ active = 2 /\ pc = "ok" /\ state = "ignored"
Unacknowledged == pc = "ok" /\ lostAt = "ok" /\ state = "error" /\ prior = {}
====
