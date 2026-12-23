---- MODULE UploadOrder ----
(*
  Source read at 79d34f23b52788839783c7948618f02dcaefb838 plus local changes.
  src/app/App.tsx:155,199-201,257-278,434-483,973-976,998,1418-1433
    replacements.current, files, addAssets, addImage, insertImage, patch,
    dest, original, key, token, ownsTarget and Library.pick.
  src/uploadImages.ts:4-21 uploadImages, api.upload, onUpload and errors.

  One tab, one stable, present image node on the active canvas. A key is
  the canvas and node IDs separated by NUL, which valid IDs cannot contain.
  Each selection targets one file. Upload numbers are fresh Symbols in
  selection order, 0 is no owner and the initial image, Manual is a
  distinct existing library asset. At most one library pick during a wait.
  User input is optional. Failed uploads are selected by FailAt.
  A settlement and its microtasks finish before the next user
  event or network completion. Callbacks do not throw. Assume every pending promise settles and its callback runs. A
  queued addAssets update counts as kept. expected and latest record the
  user-visible contract independently of the token map. last records
  settlement order for witnesses. errors records calls to toast, and
  reported is the set of failures of the then most recent selection.
  UploadTarget covers switching canvases, deletion and free drops. Omit
  undo, other keys, render timing, persistence, network and server state.
*)
EXTENDS Naturals
CONSTANTS Count, AllowPick, FailAt
Uploads == 1..Count
Manual == Count + 1
VARIABLES next, pc, owner, image, kept, errors, latest, expected, picked, last, reported
selection == <<next, latest, picked>>
callbacks == <<pc, kept, errors, last, reported>>
vars == <<selection, callbacks, owner, image, expected>>

Init ==
  /\ next = 1 /\ pc = [i \in Uploads |-> "idle"]
  /\ owner = 0 /\ image = 0 /\ kept = {} /\ errors = {}
  /\ latest = 0 /\ expected = 0 /\ picked = FALSE /\ last = 0 /\ reported = {}

Start ==
  /\ next <= Count
  /\ pc' = [pc EXCEPT ![next] = "waiting"]
  /\ owner' = next
  /\ latest' = next /\ next' = next + 1
  /\ UNCHANGED <<picked, image, expected, kept, errors, last, reported>>

Pick ==
  /\ AllowPick /\ ~picked /\ \E i \in Uploads : pc[i] = "waiting"
  /\ owner' = 0
  /\ image' = Manual
  /\ latest' = Manual /\ expected' = Manual /\ picked' = TRUE
  /\ UNCHANGED <<next, callbacks>>

Finish(i) ==
  /\ pc[i] = "waiting"
  /\ last' = i
  /\ owner' = IF owner = i THEN 0 ELSE owner
  /\ IF i \in FailAt
     THEN /\ pc' = [pc EXCEPT ![i] = "failed"]
          /\ errors' = IF owner = i THEN errors \cup {i} ELSE errors
          /\ reported' = IF latest = i THEN reported \cup {i} ELSE reported
          /\ UNCHANGED <<image, expected, kept>>
     ELSE /\ pc' = [pc EXCEPT ![i] = "uploaded"]
          /\ kept' = kept \cup {i}
          /\ image' = IF owner = i THEN i ELSE image
          /\ expected' = IF latest = i THEN i ELSE expected
          /\ UNCHANGED <<errors, reported>>
  /\ UNCHANGED selection

Idle == (\A i \in Uploads : pc[i] # "waiting") /\ UNCHANGED vars
Next == Start \/ Pick \/ (\E i \in Uploads : Finish(i)) \/ Idle
Spec == Init /\ [][Next]_vars /\ \A i \in Uploads : WF_vars(Finish(i))

TypeOK ==
  /\ pc \in [Uploads -> {"idle", "waiting", "failed", "uploaded"}]
  /\ next \in 1..Manual /\ owner \in 0..Count /\ image \in 0..Manual
  /\ latest \in 0..Manual /\ expected \in 0..Manual /\ picked \in BOOLEAN
  /\ last \in 0..Count /\ kept \subseteq Uploads /\ errors \subseteq FailAt
OwnsToken == owner = IF latest \in Uploads /\ pc[latest] = "waiting" THEN latest ELSE 0
LatestChoice == image = expected
Library == kept = {i \in Uploads : pc[i] = "uploaded"}
ErrorScope == errors = reported
Returns == \A i \in Uploads : pc[i] = "waiting" ~> pc[i] \in {"uploaded", "failed"}

Overlap == pc[1] = "waiting" /\ pc[2] = "waiting"
Reversed == pc[1] = "uploaded" /\ pc[2] = "uploaded" /\ last = 1 /\ image = 2
OlderFirst == pc[1] = "uploaded" /\ pc[2] = "waiting" /\ image = 0
LibraryWins == pc[1] = "uploaded" /\ image = Manual
RetryPick == picked /\ image = 2
NewFailed == pc[2] = "failed" /\ pc[1] = "uploaded" /\ last = 1 /\ image = 0
OldFailed == pc[1] = "failed" /\ pc[2] = "waiting" /\ errors = {}
====
