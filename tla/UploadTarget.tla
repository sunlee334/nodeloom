---- MODULE UploadTarget ----
(*
  Source read at uncommitted tree, with these source blobs.
  src/App.tsx:156-187,227-241,254-290,325-375 503854d62f00143097202d54998bdcf9fea32469
    files, addAssets, addImage, patch, newBlock, remove, selectCanvas,
    original, dest, assets, nodes and edges
  src/workspace.ts:43-50,64-73,82-87 1d9a3a04df21fb8616621ca3a826c040ad3daa25
    now, edit and switchTo share latest.current

  Start at await api.upload for one file. Target is an existing image,
  a node accepting an input, or no destination. IDs are stable and unique.
  The user may delete that node or switch between two canvases until the
  promise settles. No fairness for user actions. Assume eventual settlement
  and scheduling of its callback. FailAt contains 1 for a rejected upload.
  A callback runs without reentry. Count an enqueued asset update as kept.
  Changes records only this callback's graph edits. Stop at its return.
  Omit rendering, persistence, undo, other uploads and server internals.
*)
CONSTANTS Target, Options, FailAt
VARIABLES pc, original, present, kept, changes
canvas == <<original, present>>
upload == <<pc, kept, changes>>
vars == <<canvas, upload>>

Init ==
  /\ original = TRUE /\ present = (Target # "none")
  /\ pc = "waiting" /\ kept = FALSE /\ changes = {}

Delete ==
  /\ "delete" \in Options /\ pc = "waiting" /\ original /\ present
  /\ present' = FALSE /\ UNCHANGED <<original, upload>>

Switch ==
  /\ "switch" \in Options /\ pc = "waiting"
  /\ original' = ~original /\ UNCHANGED <<present, upload>>

AddImage ==
  IF Target # "none" /\ ~present THEN {}
  ELSE IF present /\ Target = "image" THEN {"patch"}
  ELSE IF Target = "none" THEN {"insert"}
  ELSE {"insert", "wire"}

Finish ==
  /\ pc = "waiting" /\ UNCHANGED canvas
  /\ IF 1 \in FailAt
     THEN /\ pc' = "failed" /\ UNCHANGED <<kept, changes>>
     ELSE /\ pc' = "uploaded" /\ kept' = TRUE
          /\ changes' = IF original THEN AddImage ELSE {}

Done == pc # "waiting" /\ UNCHANGED vars
Next == Delete \/ Switch \/ Finish \/ Done
Spec == Init /\ [][Next]_vars /\ WF_vars(Finish)

TypeOK ==
  /\ original \in BOOLEAN /\ present \in BOOLEAN /\ kept \in BOOLEAN
  /\ pc \in {"waiting", "uploaded", "failed"}
  /\ changes \in {{}, {"patch"}, {"insert"}, {"insert", "wire"}}

Library == kept = (pc = "uploaded")
NoDangling == "wire" \in changes => present
OriginalOnly == changes # {} => original /\ pc = "uploaded"
Placement ==
  pc = "uploaded" /\ original =>
    /\ (changes = {"patch"}) = (present /\ Target = "image")
    /\ ("wire" \in changes) = (present /\ Target = "input")
    /\ (changes = {"insert"}) = (Target = "none")
Returns == <>(pc # "waiting")

Deleted == pc = "uploaded" /\ Target # "none" /\ ~present /\ kept /\ changes = {}
Switched == pc = "uploaded" /\ ~original /\ kept /\ changes = {}
Patched == changes = {"patch"}
Wired == "wire" \in changes
Inserted == changes = {"insert"}
Rejected == pc = "failed"
====
