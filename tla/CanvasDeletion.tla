---- MODULE CanvasDeletion ----
(*
   Source read at 5aaddc5a1fd9e42f79d5758c8b8b00fa35e13609 plus local changes.
   src/app/Canvases.tsx:67-99,251-274 deleteButton and confirm by row ID
   src/app/App.tsx:479-484,1336-1348 remove callback and resetEditor
   src/app/workspace.ts:63-121,132-170 useWorkspace, change, removeCanvas,
     resetHistory, flush, receive, latest, dirty, sending, undo and redo
   src/canvas/graph.ts:34-36 empty
   shared/runtime.ts:86-114 applyChange and mergeFeed
   server/storage/documents.ts:38-101 changes, write, save, attach
   server/storage/runs.ts:183-207 runStore.save and run_events
   server/storage/transaction.ts:3-13 atomic

   One enabled click in one tab. No busy indicator or transfer at the click.
   Initial IDs name positions in a nonempty list. The fresh ID never repeats.
   Graph tokens preserve each canvas and its selection. Zero means blank.
   Seed one undo and redo entry and an open inspector for the active ID.
   An earlier PUT can already be in flight with the same IDs and selection.
   Each JS turn runs to its next await. A delete or a new feed cursor with
   changes gives dirty a different immutable snapshot. A successful reply
   immediately starts the next PUT if the snapshot changed.

   A run for the clicked ID may finish before or after the click. Assume
   matching node inputs on original graphs and output patches that replace
   one another. Missing documents yield events without patches. SQLite
   BEGIN IMMEDIATE excludes all other writers across the head, document
   rows and event log, so each save and each result commits atomically.
   Committed rows persist. Timers, writes, replies and polls eventually run,
   without a clock bound. No further input, loss, retries, conflicts or
   crashes. WorkspaceSave, SaveConflict, LostSaveAck and ResultAttach cover
   the separate save and result protocols.
*)
EXTENDS Naturals, Sequences

CONSTANTS Count, Confirm, Prior, Results
Ids == 1..Count
Fresh == Count + 1
Original == [i \in Ids |-> i]
Canvas(id, graph, output) == [id |-> id, graph |-> graph, output |-> output]
Workspace(cs, id, n) == [canvases |-> cs, active |-> id, cursor |-> n]
None == Workspace(<<>>, 0, 0)
Values(s) == {s[i] : i \in DOMAIN s}
Header(w) == [order |-> [i \in DOMAIN w.canvases |-> w.canvases[i].id], active |-> w.active]

VARIABLES target, initial, clicked, latest, undo, redo, inspector,
          dirty, sending, snapshot, head, rows, posted, patches
choice == <<target, initial, clicked>>
editor == <<latest, undo, redo, inspector>>
writer == <<sending, snapshot>>
log == <<posted, patches>>
db == <<head, rows, log>>
vars == <<choice, editor, dirty, writer, db>>

Init ==
  /\ target \in Ids /\ initial \in Ids /\ clicked = FALSE
  /\ latest = Workspace([i \in Ids |-> Canvas(i, i, 0)], initial, 0)
  /\ undo = <<latest.canvases[initial]>> /\ redo = undo /\ inspector = initial
  /\ dirty = IF Prior THEN latest ELSE None
  /\ sending = IF Prior THEN "put" ELSE "idle"
  /\ snapshot = dirty /\ head = Header(latest) /\ rows = Values(latest.canvases)
  /\ posted = 0 /\ patches = {}

Decide ==
  /\ ~clicked /\ clicked' = TRUE
  /\ IF Confirm
     THEN LET keep == SelectSeq(latest.canvases, LAMBDA c : c.id # target)
              cs == IF keep = <<>> THEN <<Canvas(Fresh, 0, 0)>> ELSE keep
              switch == latest.active = target
          IN /\ latest' = Workspace(cs, IF switch THEN cs[1].id ELSE latest.active, latest.cursor)
             /\ undo' = IF switch THEN <<>> ELSE undo
             /\ redo' = IF switch THEN <<>> ELSE redo
             /\ inspector' = IF switch THEN 0 ELSE inspector
             /\ dirty' = latest'
     ELSE UNCHANGED <<editor, dirty>>
  /\ UNCHANGED <<target, initial, writer, db>>

Flush ==
  /\ sending = "idle" /\ dirty # None
  /\ sending' = "put" /\ snapshot' = dirty
  /\ UNCHANGED <<choice, editor, dirty, db>>

Apply(c, n) == IF c.id = target /\ c.graph # 0 /\ n > 0 THEN [c EXCEPT !.output = n] ELSE c
Patch(cs, n) == [i \in DOMAIN cs |-> Apply(cs[i], n)]
LastPatch(after, upto) ==
  LET events == patches \cap ((after + 1)..upto)
  IN IF events = {} THEN 0 ELSE CHOOSE n \in events : \A k \in events : k <= n
Merge(w, upto) == Workspace(Patch(w.canvases, LastPatch(w.cursor, upto)), w.active, upto)

Commit ==
  /\ sending = "put" /\ sending' = "reply"
  /\ LET w == Merge(snapshot, posted)
     IN /\ head' = Header(w)
        /\ rows' = Values(w.canvases)
  /\ UNCHANGED <<choice, editor, dirty, snapshot, log>>

Reply ==
  /\ sending = "reply"
  /\ dirty' = IF snapshot = dirty THEN None ELSE dirty
  /\ sending' = IF dirty' = None THEN "idle" ELSE "put"
  /\ snapshot' = dirty'
  /\ UNCHANGED <<choice, editor, db>>

Result ==
  /\ posted < Results /\ posted' = posted + 1
  /\ IF target \in {c.id : c \in rows}
     THEN /\ rows' = {Apply(c, posted') : c \in rows}
          /\ patches' = patches \cup {posted'}
     ELSE UNCHANGED <<rows, patches>>
  /\ UNCHANGED <<choice, editor, dirty, writer, head>>

Receive(n) ==
  /\ latest.cursor < n /\ n <= posted
  /\ latest' = Merge(latest, n)
  /\ LET change == LastPatch(latest.cursor, n)
     IN /\ dirty' = IF dirty # None /\ change > 0 THEN Merge(dirty, n) ELSE dirty
        /\ undo' = Patch(undo, change) /\ redo' = Patch(redo, change)
  /\ UNCHANGED <<choice, inspector, writer, db>>

Quiet == sending = "idle" /\ dirty = None /\ latest.cursor = Results
Idle == Quiet /\ UNCHANGED vars
Next == Decide \/ Flush \/ Commit \/ Reply \/ Result \/ Idle
        \/ \E n \in 1..Results : Receive(n)
Spec == /\ Init /\ [][Next]_vars
        /\ WF_vars(Flush) /\ WF_vars(Commit) /\ WF_vars(Reply) /\ WF_vars(Result)
        /\ \A n \in 1..Results : WF_vars(Receive(n))

Doc == [id : 1..Fresh, graph : 0..Count, output : 0..Results]
TypeOK ==
  /\ {target, initial} \subseteq Ids /\ clicked \in BOOLEAN
  /\ sending \in {"idle", "put", "reply"} /\ posted \in 0..Results /\ patches \subseteq 1..posted
  /\ undo \in Seq(Doc) /\ redo \in Seq(Doc) /\ inspector \in 0..Count
  /\ latest # None /\ rows \subseteq Doc
  /\ head.order \in Seq(1..Fresh) /\ head.active \in Values(head.order)
  /\ \A w \in {latest, dirty, snapshot} :
       /\ w.canvases \in Seq(Doc) /\ w.cursor \in 0..posted
       /\ w = None \/ w.active \in Values(Header(w).order)

Deleted == clicked /\ Confirm
Switched == Deleted /\ initial = target
ExpectedOrder == IF ~Deleted THEN Original ELSE IF Count = 1 THEN <<Fresh>>
                 ELSE SubSeq(Original, 1, target - 1) \o SubSeq(Original, target + 1, Count)
Expected == [order |-> ExpectedOrder, active |-> IF Switched THEN ExpectedOrder[1] ELSE initial]
ExpectedDoc(i, n) == Canvas(i, IF i = Fresh THEN 0 ELSE i, IF i = target THEN n ELSE 0)
Selection == Header(latest) = Expected
History ==
  /\ undo = (IF Switched THEN <<>> ELSE <<ExpectedDoc(initial, latest.cursor)>>)
  /\ redo = undo /\ inspector = (IF Switched THEN 0 ELSE initial)
Contents ==
  /\ \A w \in {latest, dirty} : \A c \in Values(w.canvases) : c = ExpectedDoc(c.id, w.cursor)
  /\ rows = {ExpectedDoc(i, posted) : i \in Values(head.order)}
Saved ==
  /\ IF dirty = None THEN head = Expected ELSE Header(dirty) = Expected
  /\ head = Expected \/ head = [order |-> Original, active |-> initial]
  /\ sending = "reply" => head = Header(snapshot)
Settles == clicked ~> (Quiet /\ head = Expected)

Inactive == Deleted /\ initial # target /\ initial # ExpectedOrder[1]
Active == Switched /\ Count > 1 /\ target = 1
OnlyCanvas == Switched /\ Count = 1 /\ Quiet /\ head = Expected
Cancelled == clicked /\ ~Confirm
OlderReply == Deleted /\ sending = "reply" /\ target \in Values(Header(snapshot).order)
LateFeed == Deleted /\ target # initial /\ target \notin Values(head.order) /\ patches # {} /\ latest.cursor = 0
Detached == Deleted /\ posted > 0 /\ patches = {}
====
